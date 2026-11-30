import { measureHand, RelativeHandControl } from './tracking.js';
import { horizontalFov, referenceFocalLength, referenceHorizontalFov } from './camera-geometry.js';
import { calibrateCamera } from './focal-calibration.js';
import { cameraError } from './camera.js';

const weightsUrl = `${import.meta.env.BASE_URL}assets/handpose/micro-handpose-0.3.0/`;

export function createGestureVision({ video, onModelReady, onFov, onPose, onError, onFrame }) {
  const control = new RelativeHandControl();
  let stopped = false, detector, inFlight = false, frame, timer, cancelCalibration, calibration;
  let width = 0, height = 0, focal = referenceFocalLength, previous = null, mediaTime = NaN;
  let lastFrame = performance.now(), lastHand = -Infinity;
  let generation = 0, resetDetector = false, missingVideo = false;

  function reportFov(result) {
    calibration = result;
    onFov({ ...result, degrees: horizontalFov(focal) });
  }

  function calibrate() {
    if (stopped || !width || !height) return;
    cancelCalibration?.();
    reportFov({ state: 'sampling', attempted: 0 });
    try { cancelCalibration = calibrateCamera(video, width, height, reportFov); }
    catch (error) { console.error('无法启动视场角校准', error); reportFov({ state: 'failed' }); }
  }

  function reset(state = 'searching') {
    control.resetTracking(state);
    generation++;
    resetDetector = true;
    previous = null;
    lastHand = -Infinity;
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    if (frame != null) {
      if (video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(frame);
      else cancelAnimationFrame(frame);
    }
    clearInterval(timer);
    cancelCalibration?.();
    if (!inFlight) detector?.dispose();
  }

  function schedule() {
    frame = video.requestVideoFrameCallback
      ? video.requestVideoFrameCallback((now, metadata) => capture(now, metadata.mediaTime))
      : requestAnimationFrame((now) => capture(now, video.currentTime));
  }

  async function capture(now, time) {
    if (stopped) return;
    frame = null;
    if (document.hidden || video.readyState < 2 || !video.videoWidth || time === mediaTime) { schedule(); return; }
    lastFrame = now;
    missingVideo = false;
    mediaTime = time;
    if (width !== video.videoWidth || height !== video.videoHeight) {
      width = video.videoWidth;
      height = video.videoHeight;
      focal = referenceFocalLength;
      reset();
      calibrate();
    }
    if (!detector) { schedule(); return; }
    if (calibration?.state === 'pending' && !control.pinched) {
      focal = calibration.result.focalLength;
      reset();
      reportFov({ state: 'done' });
    }

    if (resetDetector) { detector.reset(); resetDetector = false; }
    const attempt = generation;
    inFlight = true;
    let bitmap;
    try {
      bitmap = await createImageBitmap(video, { colorSpaceConversion: 'none' });
      if (stopped) return;
      const [hand] = await detector.detect(bitmap);
      if (stopped || attempt !== generation || document.hidden || width !== bitmap.width || height !== bitmap.height) return;
      onFrame();
      if (performance.now() - now > Math.max(450, control.frameInterval * 3)) return;
      const sample = measureHand(hand, width, height, previous, focal);
      if (sample) {
        previous = { landmarks: hand.landmarks, width, height };
        lastHand = now;
      }
      const changed = control.update(sample, now);
      onPose(control, changed, hand?.landmarks, now);
    } catch (error) {
      if (!stopped) { stop(); onError(cameraError(error)); }
    } finally {
      bitmap?.close();
      inFlight = false;
      if (stopped) detector.dispose();
      else schedule();
    }
  }

  async function load() {
    onFov({ state: 'waiting', degrees: referenceHorizontalFov });
    try {
      if (!navigator.gpu) throw new Error('WebGPU 不可用');
      const { createHandpose } = await import('@svenflow/micro-handpose');
      if (stopped) return;
      const loaded = await createHandpose({ weightsUrl, maxHands: 1, scoreThreshold: .44 });
      if (stopped) { loaded.dispose(); return; }
      detector = loaded;
      onModelReady();
    } catch (error) {
      if (!stopped) { stop(); onError(cameraError(error)); }
    }
  }
  schedule();
  timer = setInterval(() => {
    const now = performance.now();
    if (now - lastHand > Math.max(650, 4 * control.frameInterval) && lastHand !== -Infinity) reset('lost');
    if (now - lastFrame > Math.max(1000, 4 * control.frameInterval)) {
      if (!missingVideo) { reset('lost'); missingVideo = true; }
      if (detector) onPose(control, false);
    } else if (detector && !control.pose) onPose(control, false);
  }, 180);
  void load();
  return { stop, calibrate, hold() { control.anchor = null; } };
}
