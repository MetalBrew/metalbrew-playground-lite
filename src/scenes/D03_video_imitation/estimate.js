import { locale, msg } from '../../locales/index.js';
import { poseRate } from './motion.js';
import { mobileDevice } from '../../ui/mobile-layout.js';
import { mediaEvent } from '../shared/media-event.js';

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
    const scale = Math.min(1, (mobileDevice ? 720 : 960) / Math.max(width, height));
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
    const size = { resizeWidth, resizeHeight };
    const decoded = framesFromFile(source, count, duration, size, signal);
    const decode = () => decoded.next().catch((error) => {
      if (!signal.aborted) console.warn(msg.imitation.format, error);
      return { done: true };
    });
    let pendingFrame = decode();
    progress('image', 0);
    try {
      for (let frame = 0; frame < count; frame++) {
        signal.throwIfAborted();
        const next = await pendingFrame;
        pendingFrame = null;
        let image = next?.value;
        if (!image) {
          signal.throwIfAborted();
          const time = frameTime(frame, duration);
          if (Math.abs(video.currentTime - time) > .0001) {
            await mediaEvent(video, 'seeked', signal, () => { video.currentTime = time; });
          }
          image = await createImageBitmap(video, size);
        }
        if (signal.aborted) { image.close(); signal.throwIfAborted(); }
        const inference = ask({ type: 'frame', image }, [image]);
        if (next && !next.done && frame + 1 < count) pendingFrame = decode();
        const { handError } = await inference;
        if (handError) {
          handTracking = 'unavailable';
          console.warn(msg.imitation.handInterrupted, handError);
        }
        progress('image', (frame + 1) / count);
      }
    } finally {
      (await pendingFrame)?.value?.close();
      await decoded.return();
    }
    progress('lift', 0);
    const { xy, xyz, handFrames, handPoints } = await ask({ type: 'lift', aspect: height / width });
    const poster = document.createElement('canvas');
    poster.width = resizeWidth; poster.height = resizeHeight;
    const posterTime = Math.min(duration / 2, 1);
    if (Math.abs(video.currentTime - posterTime) > .0001) await mediaEvent(video, 'seeked', signal, () => { video.currentTime = posterTime; });
    poster.getContext('2d').drawImage(video, 0, 0, resizeWidth, resizeHeight);
    const thumbnail = await new Promise((resolve) => poster.toBlob(resolve, 'image/webp', .85));
    if (handFrames) handTracking = 'detected';
    else if (handTracking === 'ready') handTracking = 'missing';
    return { xy, xyz, handFrames, handPoints, handTracking, duration, thumbnail, aspect: width / height, rate: poseRate, frames: count, backend };
  } finally {
    signal.removeEventListener('abort', abort);
    worker?.terminate();
    video.removeAttribute('src'); video.load();
  }
}

export async function retargetVideo(estimated, robot, signal, progress) {
  const { xy, xyz, handFrames, handPoints, handTracking, thumbnail, aspect, ...track } = estimated;
  const angles = new Float32Array(track.frames * robot.count);
  let lastYield = performance.now();
  async function advance(fraction) {
    signal.throwIfAborted();
    if (performance.now() - lastYield < 6) return;
    progress('robot', fraction, track.backend);
    await (globalThis.scheduler?.yield?.() ?? new Promise(requestAnimationFrame));
    signal.throwIfAborted();
    lastYield = performance.now();
  }
  for (let i = 0; i < track.frames; i++) {
    robot.retarget(xyz, angles, i, i + 1, handFrames);
    await advance(.8 * (i + 1) / track.frames);
  }
  signal.throwIfAborted();
  if (!angles.every(Number.isFinite)) throw new Error(msg.video.invalidMotion);
  track.angles = await robot.smoothTrack({ ...track, angles }, (fraction) => advance(.8 + .2 * fraction));
  progress('robot', 1, track.backend);
  return track;
}
