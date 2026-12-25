import { sampleRate, wave } from './speech-data.js';

export async function encodeFlac(channels, rate) {
  const { default: flac } = await import('@audio/encode-flac');
  const encoder = await flac({ sampleRate: rate, frames: channels[0].length });
  try {
    const body = encoder.encode(channels),
      tail = encoder.flush();
    const bytes = new Uint8Array(body.length + tail.length);
    bytes.set(body);
    bytes.set(tail, body.length);
    bytes.set(encoder.head());
    return bytes;
  } finally {
    encoder.free();
  }
}

export function compressWave(bytes) {
  const pcm = new DataView(bytes.buffer, bytes.byteOffset + 44, bytes.byteLength - 44);
  const channel = new Float32Array(pcm.byteLength / 2);
  for (let i = 0; i < channel.length; i++) channel[i] = pcm.getInt16(i * 2, true) / 32768;
  return encodeFlac([channel], sampleRate);
}

function effectTrack(cues) {
  const length = Math.ceil(Math.max(...cues.map(([time, , , duration]) => time + duration)) * sampleRate);
  const bytes = wave([], length),
    pcm = new DataView(bytes.buffer, 44);
  let seed = 1;
  for (const [time, from, to, duration, noise = 0] of cues) {
    const start = Math.floor(time * sampleRate),
      count = Math.floor(duration * sampleRate);
    let phase = 0,
      filtered = 0;
    for (let i = 0; i < count; i++) {
      const u = i / count;
      phase += (2 * Math.PI * (from + (to - from) * u)) / sampleRate;
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      filtered += 0.32 * (seed / 2147483648 - filtered);
      const tone = Math.sin(phase) + 0.22 * Math.sin(phase * 2.01);
      const envelope = Math.min(1, i / 96) * (1 - u) ** 3;
      const offset = (start + i) * 2;
      const value =
        pcm.getInt16(offset, true) + Math.round(7209 * envelope * ((1 - noise) * tone + noise * filtered));
      pcm.setInt16(offset, Math.max(-32768, Math.min(32767, value)), true);
    }
  }
  return bytes;
}

export function renderAudio({ music, duration, speech, effects }) {
  if (!music) return effects && !speech ? compressWave(effectTrack(effects)) : null;
  const { sampleRate: rate, samples: backing, levels, timeline } = music;
  const frames = Math.round(rate * duration);
  const channels = [new Float32Array(frames), new Float32Array(frames)];
  const ceiling = 10 ** (-3 / 20);
  const gain = Math.min(3, 10 ** ((-18 - levels.rms_db) / 20), ceiling / 10 ** (levels.peak_db / 20));
  const voiceAt = (index) => speech?.[index] ?? 0;
  let duck = 0,
    peak = 0;
  for (let i = 0; i < frames; i++) {
    const at = (i * sampleRate) / rate,
      n = Math.floor(at);
    const voice = voiceAt(n) * (1 - at + n) + voiceAt(n + 1) * (at - n);
    const talking = Math.abs(voiceAt(n + 300)) > 0.012;
    duck += (Number(talking) - duck) * (talking ? 0.008 : 0.00012);
    const volume =
      gain * (speech ? 0.53 - 0.32 * Math.min(1, duck * 2) : 1) * Math.min(1, (frames - i) / (rate * 0.06));
    const offset = timeline.loop ? (i * 2) % backing.length : i * 2;
    for (let channel = 0; channel < 2; channel++) {
      const value = voice + (backing[offset + channel] ?? 0) * volume;
      channels[channel][i] = value;
      peak = Math.max(peak, Math.abs(value));
    }
  }
  if (peak > ceiling) {
    const trim = ceiling / peak;
    for (const channel of channels) {
      for (let i = 0; i < frames; i++) channel[i] *= trim;
    }
  }
  return encodeFlac(channels, rate);
}
