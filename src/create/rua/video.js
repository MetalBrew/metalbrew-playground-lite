import { recordingSize } from '../../simulation/wrist-camera-mounts.js';

const [width, height] = recordingSize;
export const recordingSeconds = 60;
const fps = 15;
const microseconds = 1e6;

async function videoConfig() {
  if (globalThis.VideoEncoder && globalThis.VideoDecoder) {
    for (const codec of ['avc1.42E01F', 'vp8']) {
      const config = {
        codec,
        width,
        height,
        framerate: fps,
        bitrate: 2400000,
        latencyMode: 'realtime',
        ...(codec === 'vp8' ? {} : { avc: { format: 'annexb' } }),
      };
      const [encoder, decoder] = await Promise.all([
        VideoEncoder.isConfigSupported(config),
        VideoDecoder.isConfigSupported({ codec }),
      ]);
      if (encoder.supported && decoder.supported) return config;
    }
  }
  throw Error('No WebCodecs encoder and decoder available');
}

// A ring of independent groups. Keep the preceding key frame for a seek at the left boundary.
export function videoRing(limit) {
  const groups = new Array((recordingSeconds + 1) * fps + 1);
  let head = 0,
    length = 0,
    bytes = 0;
  const group = (i) => groups[(head + i) % groups.length];
  function drop() {
    bytes -= group(0).bytes;
    groups[head] = undefined;
    head = (head + 1) % groups.length;
    length--;
  }
  function prune(from) {
    while (length && (bytes > limit || group(0).end < from)) drop();
  }
  function push(chunk) {
    const time = chunk.timestamp / microseconds;
    if (chunk.type === 'key') {
      if (length === groups.length) drop();
      groups[(head + length++) % groups.length] = { frames: [], bytes: 0 };
    }
    if (!length) return;
    const tail = group(length - 1);
    tail.frames.push({ time, chunk });
    tail.end = time;
    tail.bytes += chunk.byteLength;
    bytes += chunk.byteLength;
    prune(time - recordingSeconds);
  }
  function frames(from) {
    prune(from);
    return Array.from({ length }, (_, i) => group(i).frames).flat();
  }
  return {
    push,
    frames,
    get latest() {
      return length ? group(length - 1).end : undefined;
    },
    get bytes() {
      return bytes;
    },
  };
}

export function recordVideo(cameras, source, clock, signal, nodes) {
  const streams = new Map();
  if (!cameras.length) return streams;
  const budget = (144 * 1024 * 1024) / cameras.length;
  let timer;
  function stop() {
    clearTimeout(timer);
    for (const s of streams.values()) {
      s.unsubscribe?.();
      if (s.encoder?.state === 'configured') s.encoder.close();
    }
    streams.clear();
  }
  signal.addEventListener('abort', stop, { once: true });
  async function capture(s, time) {
    const started = performance.now();
    s.busy = true;
    let frame;
    try {
      frame = await s.read(Math.round(time * microseconds));
      if (signal.aborted) return;
      if (!frame) {
        s.dropped++;
        return;
      }
      time = frame.timestamp / microseconds;
      const keyFrame = time - s.key >= 1 || s.count >= fps;
      s.encoder.encode(frame, { keyFrame });
      if (keyFrame) {
        s.key = time;
        s.count = 0;
      }
      s.count++;
      s.error = undefined;
    } catch (error) {
      s.error = error.message;
      s.dropped++;
    } finally {
      // Leave room for the foreground renderer on software WebGL and busy GPUs.
      const elapsed = performance.now() - started;
      if (!clock.real && elapsed > 1000 / fps) s.resume = performance.now() + Math.min(500, elapsed / 2);
      frame?.close();
      s.busy = false;
    }
  }
  function tick() {
    const time = clock.real ? clock.now() : clock.at(nodes.simulationTime);
    if (!Number.isFinite(time)) return;
    let next = time + 1 / fps;
    for (const s of streams.values()) {
      if (s.encoder?.state !== 'configured') continue;
      if (time < s.due) {
        next = Math.min(next, s.due);
        continue;
      }
      const skipped = Math.floor((time - s.due) * fps);
      s.due += (skipped + 1) / fps;
      next = Math.min(next, s.due);
      s.dropped += skipped;
      if (s.busy || s.encoder.encodeQueueSize >= 2 || performance.now() < s.resume) {
        s.dropped++;
        continue;
      }
      void capture(s, time);
    }
    if (clock.real) timer = setTimeout(tick, Math.max(1, (next - time) * 1000));
  }
  async function start() {
    for (const cam of cameras)
      streams.set(cam, {
        ring: videoRing(budget),
        resume: 0,
        key: -Infinity,
        count: 0,
        dropped: 0,
        get active() {
          // A connected camera can keep returning the same sequence after a stream stalls.
          return !this.error && clock.now() - this.ring.latest < 1;
        },
      });
    // A gateway stream is already encoded. Preserve its key frames, and only
    // instantiate local encoders for the remaining cameras.
    const local = [];
    for (const [cam, s] of streams) {
      try {
        s.read = source(cam);
        if (!s.read.subscribe) {
          local.push(s);
          continue;
        }
        s.codec = s.read.codec;
        let previous = -1;
        s.unsubscribe = s.read.subscribe(
          (type, data) => {
            const timestamp = Math.max(previous + 1, Math.round(clock.now() * microseconds));
            previous = timestamp;
            s.ring.push(new EncodedVideoChunk({ type, timestamp, data }));
          },
          (error) => {
            s.error = error.message;
          },
        );
      } catch (error) {
        s.error = error.message;
      }
    }
    if (!local.length) return;
    const config = await videoConfig();
    if (signal.aborted) return;
    const start = clock.now();
    let i = 0;
    for (const s of local) {
      try {
        s.due = start + i++ / local.length / fps;
        s.codec = config.codec;
        s.encoder = new VideoEncoder({
          output: s.ring.push,
          error: (error) => {
            s.error = error.message;
          },
        });
        s.encoder.configure(config);
      } catch (error) {
        s.error = error.message;
      }
    }
    if (clock.real) tick();
    else nodes.events.addEventListener('snapshot', tick, { signal });
  }
  start().catch((error) => {
    for (const s of streams.values()) if (!s.unsubscribe && !s.error) s.error = error.message;
  });
  return streams;
}

// Decode only the prefix of each selected GOP. No decoded video is retained between reviews.
export async function decode(stream, frames, selected, width, signal, crop) {
  const wanted = new Set(selected.map((row) => row.chunk.timestamp));
  const images = new Map();
  const canvas = new OffscreenCanvas(width, Math.round((width * 9) / 16));
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  let failure;
  const decoder = new VideoDecoder({
    output(frame) {
      try {
        if (!wanted.has(frame.timestamp)) return;
        if (crop) {
          const { displayWidth: w, displayHeight: h } = frame;
          const [x, y, dx, dy] = crop;
          const scale = Math.min(width / (dx * w), canvas.height / (dy * h));
          const dw = dx * w * scale,
            dh = dy * h * scale;
          ctx.drawImage(
            frame,
            x * w,
            y * h,
            dx * w,
            dy * h,
            (width - dw) / 2,
            (canvas.height - dh) / 2,
            dw,
            dh,
          );
        } else ctx.drawImage(frame, 0, 0, width, canvas.height);
        const rgba = ctx.getImageData(0, 0, width, canvas.height).data;
        images.set(frame.timestamp, new Uint8Array(rgba.buffer));
      } catch (error) {
        failure = error;
      } finally {
        frame.close();
      }
    },
    error(error) {
      failure = error;
    },
  });
  try {
    decoder.configure({ codec: stream.codec });
    let next = 0;
    for (const row of selected) {
      const i = frames.indexOf(row, next);
      let first = i;
      while (first > next && frames[first].chunk.type !== 'key') first--;
      for (let j = first; j <= i; j++) {
        signal.throwIfAborted();
        decoder.decode(frames[j].chunk);
      }
      next = i + 1;
    }
    await decoder.flush();
    if (failure) throw failure;
    if (images.size !== wanted.size) throw Error('Incomplete video decode');
    return images;
  } catch (error) {
    throw failure ?? error;
  } finally {
    if (decoder.state !== 'closed') decoder.close();
  }
}
