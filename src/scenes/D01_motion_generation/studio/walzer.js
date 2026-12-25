import { compileProgram, loadSamplePacks, validateScore } from 'walzerjs';
import { unzipSync } from 'fflate';
import { manifest } from '../../downloads.js';
import { msg } from '../../../locales/index.js';
import { musicProgram } from './music-program.js';

const sampleRate = 48000;
let module;

function smoothLoop(channels, rate, loop) {
  const start = Math.round(loop[0] * rate),
    end = Math.min(channels[0].length, Math.round(loop[1] * rate)),
    fade = Math.min(start, end - start, Math.round(rate * 0.006));
  for (let i = 0; i < fade; i++) {
    const mix = 0.5 - 0.5 * Math.cos((Math.PI * (i + 1)) / fade);
    for (const channel of channels) {
      const at = end - fade + i;
      channel[at] += mix * (channel[start - fade + i] - channel[at]);
    }
  }
}

async function recordings(compiled, downloads, decode) {
  const banks = new Map(),
    samples = {};
  for (const [id, asset] of Object.entries(compiled.sources)) {
    const file = asset.bundled
      ? asset.url.slice('audio/'.length)
      : asset.url.split('/').pop().split('_')[0] + '-' + asset.zone + '.mp3';
    const key = 'scenes/D01_motion_generation/walzer/' + file.split(/[.-]/)[0] + '.zip';
    if (!manifest[key]) throw new Error('Unavailable sample: ' + id);
    if (!banks.has(key)) banks.set(key, new Map());
    banks.get(key).set(file, id);
  }
  await Promise.all(
    [...banks].map(async ([key, files]) => {
      const [bytes] = await downloads.load([key]);
      const bank = unzipSync(bytes, { filter: (entry) => files.has(entry.name) });
      downloads.release([key]);
      for (const [file, id] of files) {
        if (!bank[file]) throw new Error('Missing sample: ' + id);
        samples[id] = await decode(bank[file], compiled.sources[id].sampleRate ?? 44100);
        const { left, right, rate } = samples[id];
        const channels = right ? [left, right] : [left];
        const source = compiled.sources[id];
        if (source.format === 'webaudiofont' && source.loop) smoothLoop(channels, rate, source.loop);
        let peak = 1;
        for (const channel of channels) {
          for (let i = 0; i < channel.length; i++) peak = Math.max(peak, Math.abs(channel[i]));
        }
        if (peak > 1) {
          for (const channel of channels) {
            for (let i = 0; i < channel.length; i++) channel[i] /= peak;
          }
        }
        Object.assign(compiled.score.assets[id], {
          sampleRate: rate,
          frames: left.length,
          channels: right ? 2 : 1,
        });
      }
    }),
  );
  for (const { event, asset, speed, loop } of compiled.deferred) {
    const item = compiled.score.events[event],
      seconds = samples[asset].left.length / samples[asset].rate;
    if (speed !== undefined) (item.p ??= {}).speed = speed * seconds;
    if (loop) item.src.loop = loop.map((x) => x * seconds);
  }
  for (const event of compiled.score.events) {
    const { src } = event;
    if (src.sample?.startsWith('gm/') && event.p?.release == null) {
      const bowed = /^gm\/(violin|cello|string_ensemble_1)\//.test(src.sample);
      const wind = /^gm\/(flute|clarinet|alto_sax|trumpet)\//.test(src.sample);
      if (bowed || wind) {
        const p = (event.p ??= {});
        p.attack = Math.min(event.d * 0.15, bowed ? 0.024 : 0.009);
        p.decay = 0.001;
        p.sustain = 1;
        p.release = Math.min(event.d * 0.55, bowed ? 0.19 : 0.095);
      }
    }
    if (!src.loop) continue;
    const { rate, left } = samples[src.sample];
    const end = left.length / rate;
    if (src.loop[1] > end) src.loop = [Math.max(0, Math.min(src.loop[0], end - 0.01)), end];
  }
  return samples;
}

function render(engine, score, recordings, intensity, duration) {
  const handle = engine.music_new(),
    encoder = new TextEncoder();
  function submit(parts, load) {
    const pointers = parts.map((part) => {
      if (!part) return 0;
      const ptr = engine.music_alloc(part.byteLength);
      new Uint8Array(engine.memory.buffer, ptr, part.byteLength).set(
        new Uint8Array(part.buffer, part.byteOffset, part.byteLength),
      );
      return ptr;
    });
    try {
      if (load(...pointers))
        throw new Error(
          new TextDecoder().decode(
            new Uint8Array(
              engine.memory.buffer,
              engine.music_error_ptr(handle),
              engine.music_error_len(handle),
            ),
          ),
        );
    } finally {
      parts.forEach((part, i) => {
        if (part) engine.music_free(pointers[i], part.byteLength);
      });
    }
  }
  try {
    for (const [id, { left, right, rate }] of Object.entries(recordings)) {
      const key = encoder.encode(id);
      submit([key, left, right], (ptr, a, b) =>
        engine.music_sample(handle, ptr, key.length, rate, a, b, left.length),
      );
    }
    const bytes = encoder.encode(JSON.stringify(score));
    submit([bytes], (ptr) => engine.music_load(handle, ptr, bytes.length, sampleRate));
    engine.music_intensity(handle, intensity);
    const frames = Math.round(duration * sampleRate),
      samples = new Float32Array(frames * 2);
    for (let frame = 0; frame < frames; frame += 512) {
      const count = Math.min(512, frames - frame),
        out = engine.music_render(handle, count);
      if (!out) throw new Error(msg.studio.invalidMusic);
      samples.set(new Float32Array(engine.memory.buffer, out, count * 2), frame * 2);
    }
    return samples;
  } finally {
    engine.music_destroy(handle);
  }
}

export async function renderMusic({ source, intensity = 1, duration }, downloads, decode) {
  if (!(Number.isFinite(intensity) && intensity >= 0 && intensity <= 1))
    throw new Error(msg.studio.invalidMusic);
  const program = musicProgram(source);
  if (!module) {
    const [bytes] = await downloads.load(['walzer']);
    module = await WebAssembly.compile(bytes);
    downloads.release(['walzer']);
  }
  if (source.includes('gm_')) await loadSamplePacks(['fluid']);
  const compiled = compileProgram(program),
    { score, warnings } = compiled;
  if (!score.events.length || score.seconds > 120 || compiled.needs?.length)
    throw new Error(msg.studio.invalidMusic);
  const length = duration ?? Math.min(120, score.seconds + (score.loop === false ? (score.tail ?? 0) : 0));
  if (!Number.isFinite(length) || length <= 0 || length > 120) throw new Error(msg.studio.invalidMusic);
  const assets = await recordings(compiled, downloads, decode);
  const issues = validateScore(score);
  if (issues.length) throw new Error(JSON.stringify(issues.slice(0, 3)));
  const engine = await WebAssembly.instantiate(module, {});
  const samples = render(engine.exports, score, assets, intensity, length);
  let peak = 0,
    energy = 0,
    side = 0;
  for (let i = 0; i < samples.length; i += 2) {
    const l = samples[i],
      r = samples[i + 1];
    peak = Math.max(peak, Math.abs(l), Math.abs(r));
    energy += l * l + r * r;
    side += Math.abs(l - r);
  }
  if (!Number.isFinite(energy) || peak < 0.0001) throw new Error(msg.studio.invalidMusic);
  const db = (value) => +(20 * Math.log10(value)).toFixed(2);
  const levels = { peak_db: db(peak), rms_db: db(Math.sqrt(energy / samples.length)), stereo: side > 0.001 };
  const tracks = score.tracks.map((track) => track.name);
  const events = score.events.map(({ t, d, track, note, p, src }) => [
    t,
    d,
    track,
    note ?? null,
    p?.velocity ?? 1,
    src.sample ?? src.wave,
  ]);
  const timeline = {
    seconds: score.seconds,
    bpm: (240 * score.cycles) / score.seconds,
    bars: score.cycles,
    loop: score.loop !== false,
    tracks,
    columns: ['start', 'duration', 'track', 'midi', 'velocity', 'sound'],
    events,
  };
  return {
    meta: { source, intensity },
    score,
    timeline,
    samples,
    sampleRate,
    levels,
    warnings: warnings.map((w) => w.message ?? String(w)),
  };
}
