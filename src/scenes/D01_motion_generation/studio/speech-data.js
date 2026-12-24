import { msg } from '../../../locales/index.js';
import { minimaxModel, normalizeMinimax } from './minimax-spec.js';

export const speechModel = 'Parlando-5M';
export const speechAssets = 'scenes/D01_motion_generation/parlando/';
export const speechResources = [
  'ort',
  ...['config.json', 'frontend.zip', 'model.onnx'].map((name) => speechAssets + name),
];
export const sampleRate = 24000;
export const voices = { EN_F1: msg.speech.warm, EN_F2: msg.speech.bright, EN_M1: msg.speech.deep };
export const styleLabels = {
  neutral: msg.speech.calm,
  happy: msg.speech.happy,
  sad: msg.speech.sad,
  angry: msg.speech.angry,
  loud: msg.speech.loud,
  soft: msg.speech.soft,
  slow: msg.speech.slow,
  fast: msg.speech.fast,
  tender: msg.speech.gentle,
  excited: msg.speech.excited,
  tired: msg.speech.tired,
  whisper: msg.speech.whisper,
};
export const styles = Object.keys(styleLabels);

const controls = {
  speed: [1, 0.5, 2],
  pitch: [0, -12, 12],
  pitchRange: [1, 0, 2],
  breathiness: [0, -1, 1],
  tilt: [0, -12, 12],
  whisper: [0, 0, 1],
};

export function normalizeLines(lines) {
  if (!Array.isArray(lines) || !lines.length || lines.length > 16) throw new Error(msg.speech.count);
  let last = -1;
  return lines.map((line) => {
    if (
      typeof line?.text !== 'string' ||
      !line.text.trim() ||
      line.text.length > 300 ||
      /[\r\n]/.test(line.text) ||
      /[^\u0020-\u007e\u00a0-\u024f\u2010-\u2026]/u.test(line.text)
    )
      throw new Error(msg.speech.line);
    const startSample = Math.round(line.start * sampleRate);
    if (
      typeof line.start !== 'number' ||
      !Number.isInteger(startSample) ||
      line.start < 0 ||
      line.start >= 120 ||
      startSample <= last
    )
      throw new Error(msg.speech.start);
    last = startSample;
    const voice = line.voice ?? 'EN_F1';
    if (!Object.hasOwn(voices, voice)) throw new Error(msg.speech.voice);
    const style = typeof line.style === 'string' ? { [line.style]: 1 } : (line.style ?? { neutral: 1 });
    if (typeof style !== 'object' || Array.isArray(style)) throw new Error(msg.speech.style);
    const entries = Object.entries(style);
    if (
      !entries.length ||
      entries.some(
        ([name, weight]) => !styles.includes(name) || !Number.isFinite(weight) || weight < 0 || weight > 1,
      ) ||
      entries.reduce((sum, [, weight]) => sum + weight, 0) > 1.000001
    )
      throw new Error(msg.speech.weights);
    const result = { text: line.text.trim(), startSample, voice, style };
    for (const [key, [fallback, min, max]] of Object.entries(controls)) {
      const value = line[key] ?? fallback;
      if (!Number.isFinite(value) || value < min || value > max)
        throw new Error(msg.speech.range(key, min, max));
      result[key] = value;
    }
    return result;
  });
}

export function wave(segments, length, rate = sampleRate, channels = 1) {
  const bytes = new Uint8Array(44 + length * 2);
  const view = new DataView(bytes.buffer);
  const tag = (at, str) => bytes.set(new TextEncoder().encode(str), at);
  tag(0, 'RIFF');
  tag(8, 'WAVEfmt ');
  tag(36, 'data');
  view.setUint32(4, bytes.length - 8, true);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(40, length * 2, true);
  for (const { offset, samples } of segments) {
    for (let i = 0; i < samples.length; i++)
      view.setInt16(44 + (offset + i) * 2, Math.round(samples[i] * 32767), true);
  }
  return bytes;
}

export function speechScript(meta) {
  return meta.lines.map(({ startSample, endSample, words, sentences, ...line }) => {
    if (line.gap === undefined) line.start = startSample / meta.sampleRate;
    return line;
  });
}

export function checkSpeech(meta, audio, duration) {
  if (meta == null && audio == null) return;
  const invalid = () => {
    throw new Error(msg.speech.timeline);
  };
  if (
    ![speechModel, minimaxModel].includes(meta?.model) ||
    meta.sampleRate !== sampleRate ||
    !Number.isInteger(meta.sampleCount) ||
    meta.sampleCount < 1 ||
    meta.sampleCount > 120 * sampleRate ||
    !(audio instanceof Uint8Array) ||
    audio.length < 42
  )
    invalid();
  if (meta.sampleCount > Math.round(duration * sampleRate)) {
    const end = meta.sampleCount / sampleRate;
    throw Object.assign(new Error(msg.speech.duration(end.toFixed(4), duration)), {
      code: 'speech_duration',
      end,
      duration,
    });
  }
  const view = new DataView(audio.buffer, audio.byteOffset, audio.byteLength);
  if (
    view.getUint32(0) !== 0x664c6143 ||
    (audio[4] & 127) !== 0 ||
    view.getUint32(18) !== sampleRate * 4096 + 15 * 16 ||
    view.getUint32(22) !== meta.sampleCount
  )
    invalid();
  if (!Array.isArray(meta.lines) || !meta.lines.length || meta.lines.at(-1)?.endSample !== meta.sampleCount)
    invalid();
  const remote = meta.model === minimaxModel;
  const script = speechScript(meta);
  const normalized = remote ? normalizeMinimax(script) : normalizeLines(script);
  const validProsody = (value) =>
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.entries(value).every(([name, amount]) =>
      name === 'curve'
        ? Array.isArray(amount) && amount.length === 16 && amount.every(Number.isFinite)
        : Number.isFinite(amount),
    );
  const interval = (item, min, max) =>
    Number.isInteger(item?.startSample) &&
    Number.isInteger(item.endSample) &&
    item.startSample >= min &&
    item.endSample >= item.startSample &&
    item.endSample <= max;
  function checkStamps(stamps, parent) {
    if (!Array.isArray(stamps) || !stamps.length) invalid();
    let cursor = parent.startSample;
    for (const stamp of stamps) {
      if (!interval(stamp, cursor, parent.endSample) || typeof stamp.text !== 'string') invalid();
      cursor = stamp.endSample;
    }
  }
  let previous = 0;
  for (const [index, line] of meta.lines.entries()) {
    if (
      !interval(line, previous, meta.sampleCount) ||
      line.endSample === line.startSample ||
      !Array.isArray(line.words)
    )
      invalid();
    const lastEnd = previous;
    previous = line.endSample;
    if (remote) {
      if (
        line.start !== undefined ||
        line.voice !== normalized[index].voice ||
        (line.gap !== undefined && lastEnd + Math.round(line.gap * sampleRate) !== line.startSample)
      )
        invalid();
      checkStamps(line.sentences, line);
      if (line.words.length) checkStamps(line.words, line);
      for (const word of line.words)
        if (word.pronunciation !== undefined) checkStamps(word.pronunciation, word);
      continue;
    }
    if (
      line.sentences !== undefined ||
      !line.words.length ||
      Object.entries(normalized[index]).some(
        ([key, value]) => JSON.stringify(line[key]) !== JSON.stringify(value),
      )
    )
      invalid();
    let cursor = line.startSample;
    for (const word of line.words) {
      if (
        !interval(word, cursor, line.endSample) ||
        typeof word.text !== 'string' ||
        !Array.isArray(word.parts) ||
        !word.parts.length ||
        !Array.isArray(word.syllables) ||
        !word.syllables.length
      )
        invalid();
      if (
        word.parts.some((part) => typeof part?.text !== 'string' || !validProsody(part.prosody)) ||
        word.parts.map(({ text }) => text).join('') !== word.text
      )
        invalid();
      let syllableEnd = word.startSample;
      for (const syllable of word.syllables) {
        if (typeof syllable?.text !== 'string' || !interval(syllable, syllableEnd, word.endSample)) invalid();
        syllableEnd = syllable.endSample;
      }
      cursor = word.endSample;
    }
  }
}

export function speechTiming(meta) {
  const seconds = (value) => value / meta.sampleRate;
  if (meta.model === minimaxModel) {
    const bounds = (item) => ({ start: seconds(item.startSample), end: seconds(item.endSample) });
    const stamp = (item) => ({ text: item.text, ...bounds(item) });
    return {
      model: meta.model,
      ends_at: seconds(meta.sampleCount),
      lines: meta.lines.map(({ startSample, endSample, sentences, words, ...script }) => ({
        ...script,
        start: seconds(startSample),
        end: seconds(endSample),
        duration: seconds(endSample - startSample),
        sentences: sentences.map(stamp),
        words: words.map((w) => ({
          word: w.text,
          ...bounds(w),
          ...(w.pronunciation && { pronunciation: w.pronunciation.map(stamp) }),
        })),
      })),
    };
  }
  return {
    ends_at: seconds(meta.sampleCount),
    lines: meta.lines.map((line) => ({
      text: line.words.map((word) => word.text).join(' '),
      start: seconds(line.startSample),
      end: seconds(line.endSample),
      duration: seconds(line.endSample - line.startSample),
      words: line.words.map((word) => ({
        word: word.text,
        start: seconds(word.startSample),
        end: seconds(word.endSample),
        syllables: word.syllables.map((s) => ({
          text: s.text,
          start: seconds(s.startSample),
          end: seconds(s.endSample),
        })),
      })),
    })),
  };
}
