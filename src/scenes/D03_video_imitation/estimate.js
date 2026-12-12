import { locale, msg } from '../../language.js';
import { poseRate } from './motion.js';
import { createHandObservations } from './hand-observations.js';

function mediaEvent(video, name, signal, update = () => {}) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const events = new AbortController();
    const options = { once: true, signal: events.signal };
    function finish(error) { events.abort(); if (error) reject(error); else resolve(); }
    signal.addEventListener('abort', () => finish(signal.reason), options);
    video.addEventListener(name, () => finish(), options);
    video.addEventListener('error', () => finish(new Error(msg.imitation.format)), options);
    update();
  });
}

async function* framesFromFile(source, count, duration, size, signal) {
  if (!source || typeof VideoDecoder === 'undefined') return;
  const { ALL_FORMATS, BlobSource, CanvasSink, Input } = await import('mediabunny');
  signal.throwIfAborted();
  const input = new Input({ source: new BlobSource(source), formats: ALL_FORMATS });
  const abort = () => input.dispose();
  signal.addEventListener('abort', abort, { once: true });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !await track.canDecode()) return;
    const first = await track.getFirstTimestamp();
    const sink = new CanvasSink(track, { width: size.resizeWidth, height: size.resizeHeight, fit: 'contain', poolSize: 2 });
    function* timestamps() {
      for (let i = 0; i < count; i++) yield Math.max(first, frameTime(i, duration));
    }
    for await (const frame of sink.canvasesAtTimestamps(timestamps())) {
      signal.throwIfAborted();
      yield frame ? await createImageBitmap(frame.canvas) : null;
    }
  } finally {
    signal.removeEventListener('abort', abort);
    input.dispose();
  }
}

const frameTime = (frame, duration) => Math.min(frame / poseRate, Math.max(0, duration - .001));

export async function hasAudioTrack(source, signal) {
  const { ALL_FORMATS, BlobSource, Input } = await import('mediabunny');
  signal.throwIfAborted();
  const input = new Input({ source: new BlobSource(source), formats: ALL_FORMATS });
  const abort = () => input.dispose();
  signal.addEventListener('abort', abort, { once: true });
  try {
    return !!await input.getPrimaryAudioTrack();
  } finally {
    signal.removeEventListener('abort', abort);
    input.dispose();
  }
}

export async function estimateVideo(url, signal, progress, source, mirrored) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
  signal.throwIfAborted();
  if (adapter && !adapter.info?.isFallbackAdapter) {
    try { return await estimate(url, signal, progress, source, true, mirrored); }
    catch (error) {
      signal.throwIfAborted();
      console.warn(msg.imitation.gpuFailed, error);
    }
  }
  return estimate(url, signal, progress, source, false, mirrored);
}

async function estimate(url, signal, report, source, gpu, mirrored) {
  const video = document.createElement('video');
  video.preload = 'auto'; video.muted = true; video.playsInline = true;
  let worker, pending;
  const backend = gpu ? 'WebGPU' : 'CPU';
  const progress = (stage, fraction) => report(stage, fraction, backend);
  const abort = () => fail(signal.reason);
  function fail(error) { pending?.reject(error); pending = null; }
  try {
    progress('video', 0);
    await mediaEvent(video, 'loadeddata', signal, () => { video.src = url; });
    const { videoWidth: width, videoHeight: height, duration } = video;
    if (!Number.isFinite(duration) || duration <= 0 || !width || !height) throw new Error(msg.imitation.metadata);
    const count = Math.max(1, Math.ceil(duration * poseRate));
    const scale = Math.min(1, 960 / Math.max(width, height));
    const resizeWidth = Math.max(1, Math.round(width * scale)), resizeHeight = Math.max(1, Math.round(height * scale));
    worker = gpu
      ? new Worker(new URL('./gpu-worker.js', import.meta.url), { type: 'module', name: locale })
      : new Worker(new URL('./inference-worker.js', import.meta.url), { type: 'module', name: locale });
    signal.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }) => {
      if (data.stage !== undefined) { progress(data.stage, data.fraction); return; }
      if (data.error) { fail(new Error(data.error)); return; }
      pending?.resolve(data.result);
      pending = null;
    };
    worker.onerror = (event) => fail(new Error(event.message || msg.imitation.poseFailed));
    worker.onmessageerror = () => fail(new Error(msg.imitation.resultFailed));
    const ask = (message, transfer = []) => new Promise((resolve, reject) => {
      signal.throwIfAborted();
      pending = { resolve, reject };
      worker.postMessage(message, transfer);
    });
    progress('models', 0);
    const { handError: loadHandError } = await ask({ type: 'load', count, mirrored });
    let handTracking = loadHandError ? 'unavailable' : 'ready';
    if (loadHandError) console.warn(msg.imitation.handStart, loadHandError);
    const hands = createHandObservations(count, mirrored);
    const size = { resizeWidth, resizeHeight };
    const decoded = framesFromFile(source, count, duration, size, signal);
    let sequential = true;
    progress('image', 0);
    try {
      for (let frame = 0; frame < count; frame++) {
        signal.throwIfAborted();
        let image;
        if (sequential) {
          try {
            const next = await decoded.next();
            sequential = !next.done;
            image = next.value;
          } catch {
            signal.throwIfAborted();
            sequential = false;
          }
        }
        if (!image) {
          const time = frameTime(frame, duration);
          if (Math.abs(video.currentTime - time) > .0001) {
            await mediaEvent(video, 'seeked', signal, () => { video.currentTime = time; });
          }
          image = await createImageBitmap(video, size);
        }
        if (signal.aborted) { image.close(); signal.throwIfAborted(); }
        const { width, height } = image;
        const { points, detections, handError } = await ask({ type: 'frame', image }, [image]);
        hands.add(frame, detections ?? [], points, width, height);
        if (handError) {
          handTracking = 'unavailable';
          console.warn(msg.imitation.handInterrupted, handError);
        }
        progress('image', (frame + 1) / count);
      }
    } finally { await decoded.return(); }
    progress('lift', 0);
    const { xy, xyz } = await ask({ type: 'lift', aspect: height / width });
    const poster = document.createElement('canvas');
    poster.width = resizeWidth; poster.height = resizeHeight;
    const posterTime = Math.min(duration / 2, 1);
    if (Math.abs(video.currentTime - posterTime) > .0001) await mediaEvent(video, 'seeked', signal, () => { video.currentTime = posterTime; });
    poster.getContext('2d').drawImage(video, 0, 0, resizeWidth, resizeHeight);
    const thumbnail = await new Promise((resolve) => poster.toBlob(resolve, 'image/webp', .85));
    const handObservations = hands.finish();
    if (handObservations) handTracking = 'detected';
    else if (handTracking === 'ready') handTracking = 'missing';
    return { xy, xyz, handFrames: handObservations?.frames, handPoints: handObservations?.projected, handTracking, duration, thumbnail, aspect: width / height, rate: poseRate, frames: count, backend };
  } finally {
    signal.removeEventListener('abort', abort);
    worker?.terminate();
    video.removeAttribute('src'); video.load();
  }
}
