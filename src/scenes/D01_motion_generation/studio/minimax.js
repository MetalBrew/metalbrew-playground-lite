import { anySignal } from '../../../abort.js';
import { msg } from '../../../locales/index.js';
import { encodeFlac } from './audio-render.js';
import { minimaxModel, normalizeMinimax } from './minimax-spec.js';
import { sampleRate, checkSpeech } from './speech-data.js';

async function requestLine({ text, voice, speed, vol, pitch, emotion, tone, ...options }, key, signal) {
  const response = await fetch('https://api.minimax.cn/v1/t2a_v2', {
    method: 'POST', credentials: 'omit', redirect: 'error', signal,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...options, model: minimaxModel, text, stream: false, output_format: 'hex',
      voice_setting: { voice_id: voice ?? '', speed, vol, pitch, emotion },
      pronunciation_dict: tone?.length ? { tone } : undefined,
      audio_setting: { format: 'wav', sample_rate: sampleRate, channel: 1 },
      subtitle_enable: true, subtitle_type: 'word',
    }),
  });
  if (!response.ok) throw new Error(`MiniMax HTTP ${response.status}`);
  const { base_resp: status, data } = await response.json();
  if (status?.status_code !== 0) {
    const reason = String(status?.status_msg ?? '').replaceAll(key, '[key]').slice(0, 200);
    throw new Error(`MiniMax ${status?.status_code ?? '?'} · ${reason}`);
  }
  if (!data?.audio || !data.subtitle_file?.startsWith('https://')) throw new Error(msg.speech.missingAudio);
  // The signed subtitle URL is on a separate CDN. Never forward the API key.
  const subtitles = await fetch(data.subtitle_file, { credentials: 'omit', signal });
  if (!subtitles.ok) throw new Error(`MiniMax subtitles HTTP ${subtitles.status}`);
  return { hex: data.audio, subtitles: await subtitles.json() };
}

function wavBytes(hex) {
  if (Uint8Array.fromHex) return Uint8Array.fromHex(hex);
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function align(subtitles, startSample, endSample) {
  if (!Array.isArray(subtitles) || !subtitles.length) throw new Error(msg.speech.missingAudio);
  const sample = ms => {
    if (!Number.isFinite(ms) || ms < 0 || ms > (endSample - startSample) * 1000 / sampleRate + 1) throw new Error(msg.speech.timeline);
    return Math.min(endSample, startSample + Math.round(ms * sampleRate / 1000));
  };
  function stamp(item, text) {
    if (typeof text !== 'string' || item.time_end < item.time_begin) throw new Error(msg.speech.timeline);
    return { text, startSample: sample(item.time_begin), endSample: sample(item.time_end) };
  }
  const words = [];
  for (const segment of subtitles) {
    const tokens = segment.timestamped_words ?? [];
    for (let i = 0; i < tokens.length;) {
      // A pronunciation override may map several phonetic tokens to one source span.
      const first = tokens[i++], word = stamp(first, first.word);
      const parts = [first];
      while (i < tokens.length && Number.isInteger(first.word_begin) && tokens[i].word_begin === first.word_begin &&
          tokens[i].word_end === first.word_end && tokens[i].word === first.word) parts.push(tokens[i++]);
      if (parts.length > 1) {
        word.endSample = sample(parts.at(-1).time_end);
        if (parts.every(p => p.pronounce_word)) word.pronunciation = parts.map(p => stamp(p, p.pronounce_word));
      }
      words.push(word);
    }
  }
  return { sentences: subtitles.map(s => stamp(s, s.text)), words };
}

export async function synthesizeMinimax(input, apiKey, signal) {
  const specs = normalizeMinimax(input);
  const key = apiKey.trim().replace(/^cp-/, 'sk-cp-');
  const decoder = new OfflineAudioContext(1, 1, sampleRate);
  const lines = [], segments = [];
  let sampleCount = 0;
  for (const { start, gap = 0, ...spec } of specs) {
    signal.throwIfAborted();
    const startSample = start === undefined ? sampleCount + Math.round(gap * sampleRate) : Math.round(start * sampleRate);
    if (startSample < sampleCount) throw new Error(msg.speech.overlap(lines.length + 1, (sampleCount / sampleRate).toFixed(4)));
    if (startSample >= 120 * sampleRate) throw new Error(msg.speech.tooLong);
    const timeout = anySignal([signal, AbortSignal.timeout(60_000)]);
    const { hex, subtitles } = await requestLine(spec, key, timeout);
    const buffer = await decoder.decodeAudioData(wavBytes(hex).buffer);
    signal.throwIfAborted();
    sampleCount = startSample + buffer.length;
    if (sampleCount > 120 * sampleRate) throw new Error(msg.speech.tooLong);
    segments.push(buffer.getChannelData(0));
    lines.push({ ...spec, ...(start === undefined && { gap }), startSample, endSample: sampleCount, ...align(subtitles, startSample, sampleCount) });
  }
  const samples = new Float32Array(sampleCount);
  segments.forEach((segment, i) => samples.set(segment, lines[i].startSample));
  const meta = { model: minimaxModel, sampleRate, sampleCount, lines };
  const audio = await encodeFlac([samples], sampleRate);
  signal.throwIfAborted();
  checkSpeech(meta, audio, 120);
  return { meta, audio };
}
