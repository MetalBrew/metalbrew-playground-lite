import { msg } from '../../../locales/index.js';
import { compressWave } from './audio-render.js';
import { Tensor } from 'onnxruntime-web/wasm';
import { Downloads } from '../../downloads.js';
import { loadPython } from '../../../python/runtime.js';
import { createInference } from '../../../simulation/robot-inference.js';
import frontendSource from './speech.py?raw';
import {
  normalizeLines,
  sampleRate,
  speechAssets as base,
  speechModel,
  speechResources,
  wave,
} from './speech-data.js';

const downloads = new Downloads((file) => {
  if (speechResources.includes(file.key)) self.postMessage({ type: 'download', ...file });
});
let engine;

async function load() {
  const frontend = downloads.load([`${base}frontend.zip`, `${base}config.json`]);
  const weights = downloads.load([`${base}model.onnx`]).then(([bytes]) => bytes);
  const [py, session, [archive]] = await Promise.all([
    loadPython({ mode: 'python', packages: ['numpy'] }, downloads, () => {}),
    createInference(downloads, weights),
    frontend,
  ]);
  const config = downloads.json(`${base}config.json`);
  py.unpackArchive(archive, 'zip', { extractDir: '/home/pyodide' });
  if (
    config.sample_rate !== sampleRate ||
    !config.outputs.every((name) => session.outputNames.includes(name))
  )
    throw new Error(msg.speech.mismatch);
  await py.runPythonAsync(frontendSource + '\ndizione.get()\nNone');
  downloads.release(speechResources);
  return { py, session, config };
}

function python(py, name, ...args) {
  py.globals.set('_args_json', JSON.stringify(args));
  try {
    return JSON.parse(
      py.runPython(
        `__import__('json').dumps(${name}(*__import__('json').loads(_args_json)), ensure_ascii=False)`,
      ),
    );
  } finally {
    py.globals.delete('_args_json');
  }
}

async function renderLine(py, session, config, line) {
  const { expressive, hop } = config;
  const { utterances, display } = python(py, 'prepare', line.text, config);
  const style = new Float32Array(expressive.style_dim);
  for (const [name, weight] of Object.entries(line.style)) {
    expressive.styles[name].forEach((value, index) => {
      style[index] += value * weight;
    });
  }
  const waves = [],
    words = [];
  let offset = line.startSample;
  for (const part of utterances) {
    const n = part.ids.length;
    const data = (values, dims) => new Tensor('float32', Float32Array.from(values.flat()), dims);
    const ids = (values, dims) => new Tensor('int64', BigInt64Array.from(values.map(BigInt)), dims);
    const scalar = (value) => data([value], [1]);
    const quality = part.voice_quality.map(([breath, tilt, whisper]) => [
      breath + line.breathiness,
      tilt + line.tilt / expressive.tilt_scale,
      Math.min(1, Math.max(whisper, line.style.whisper || 0, line.whisper)),
    ]);
    const tensors = {
      tokens: ids(part.ids, [1, n]),
      stress: ids(part.stress, [1, n]),
      voice: ids([config.voices.indexOf(line.voice)], [1]),
      speed: scalar(line.speed),
      pitch_shift: scalar((line.pitch * Math.LN2) / 12),
      pitch_range: scalar(line.pitchRange),
      style: data(Array.from(style), [1, style.length]),
      duration_scale: data(part.duration_scale, [1, n]),
      pauses: data(part.pauses, [1, n]),
      word_offsets: data(part.word_offsets, [1, n, 2]),
      word_mask: data(part.word_mask, [1, n]),
      voice_quality: data(quality, [1, n, 3]),
      glides: data(part.glides, [1, n, 3]),
      curves: data(part.curves, [1, n, 16]),
    };
    const result = await session.run(tensors);
    const durations = Array.from(result.durations.data, Number);
    const samples = result.audio.data;
    if (
      !samples.length ||
      durations.length !== n ||
      durations.some((d) => d < 0) ||
      durations.reduce((a, b) => a + b, 0) * hop !== samples.length
    )
      throw new Error(msg.speech.invalidTimeline);
    const {
      quiet,
      gain,
      limit: [knee, ceiling],
    } = python(py, 'postprocess', part.symbols, durations, config, line.style);
    for (const [start, end, fade] of quiet) {
      for (let i = start - fade; i < start; i++) samples[i] *= (start - i) / fade;
      samples.fill(0, start, end);
      for (let i = end; i < end + fade; i++) samples[i] *= (i - end) / fade;
    }
    for (let i = 0; i < samples.length; i++) {
      const value = samples[i] * gain,
        amplitude = Math.abs(value);
      if (!Number.isFinite(value)) throw new Error(msg.speech.samples);
      samples[i] =
        amplitude <= knee
          ? value
          : Math.sign(value) * (knee + (ceiling - knee) * Math.tanh((amplitude - knee) / (ceiling - knee)));
    }
    const aligned = python(py, 'align', part.words, part.symbols, durations, hop);
    const shift = (entry) => ({
      ...entry,
      startSample: entry.startSample + offset,
      endSample: entry.endSample + offset,
    });
    for (const item of aligned) {
      const parts = display[words.length];
      words.push({
        ...shift(item),
        syllables: item.syllables.map(shift),
        text: parts.map(({ text }) => text).join(''),
        parts,
      });
    }
    waves.push({ offset, samples });
    offset += samples.length;
    if (offset > config.sample_rate * 120) throw new Error(msg.speech.tooLong);
  }
  return { line: { ...line, endSample: offset, words }, waves };
}

async function synthesize(input) {
  const specs = normalizeLines(input);
  const { py, session, config } = await engine;
  const lines = [],
    segments = [];
  for (const spec of specs) {
    if (spec.startSample < (lines.at(-1)?.endSample ?? 0))
      throw new Error(
        msg.speech.overlap(lines.length + 1, (lines.at(-1).endSample / config.sample_rate).toFixed(4)),
      );
    const rendered = await renderLine(py, session, config, spec);
    lines.push(rendered.line);
    segments.push(...rendered.waves);
  }
  const sampleCount = lines.at(-1).endSample;
  return {
    meta: { model: speechModel, sampleRate: config.sample_rate, sampleCount, lines },
    audio: await compressWave(wave(segments, sampleCount)),
  };
}

let tail = Promise.resolve();
self.onmessage = ({ data: { id, lines } }) => {
  engine ??= load();
  tail = tail.then(async () => {
    try {
      await engine;
      const result = lines ? await synthesize(lines) : null;
      self.postMessage({ id, result }, result ? [result.audio.buffer] : []);
    } catch (error) {
      self.postMessage({ id, error: error.message });
    }
  });
};
