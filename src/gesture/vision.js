import { msg } from '../locales/index.js';
import { measureHand, RelativeHandControl } from './tracking.js';
import { horizontalFov, referenceFocalLength, referenceHorizontalFov } from './camera-geometry.js';
import { calibrateCamera } from './focal-calibration.js';
import { cameraError } from './camera.js';
import { createHandDetector } from './detector.js';

const startupTimeout = 8000;

export function createGestureVision({
  video,
  onCameraReady,
  onModelReady,
  onModelError,
  onFov,
  onPose,
  onError,
  onFrame,
  onPreviewFrame,
}) {
  const control = new RelativeHandControl();
  const [track] = video.srcObject.getVideoTracks();
  let stopped = false,
    detector,
    detecting = false,
    frame,
    timer,
    calibrator,
    calibration;
  let ready = false,
    cameraReady = false,
    modelReadyAt;
  let width = 0,
    height = 0,
    focal = referenceFocalLength,
    previous = null;
  let startedAt = performance.now(),
    lastFrame = startedAt,
    lastHand = -Infinity;
  let generation = 0,
    resetDetector = false,
    missingVideo = false;

  function reportFov(result) {
    calibration = result;
    onFov({ ...result, degrees: horizontalFov(focal) });
  }

  function calibrate() {
    if (stopped || !ready) return;
    calibrator?.stop();
    reportFov({ state: 'sampling', attempted: 0 });
    calibrator = calibrateCamera(width, height, reportFov);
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
    if (frame != null) video.cancelVideoFrameCallback(frame);
    clearInterval(timer);
    calibrator?.stop();
    document.removeEventListener('visibilitychange', resumePlayback);
    if (!detecting) disposeDetector();
  }

  function fail(message) {
    stop();
    onError(message);
  }

  function disposeDetector() {
    detector?.dispose();
    detector = null;
  }

  function resumePlayback() {
    if (document.hidden || stopped) return;
    if (!ready) {
      startedAt = performance.now();
      if (detector) modelReadyAt = startedAt;
    }
    if (video.paused)
      video.play().catch((error) => {
        if (!stopped && !document.hidden)
          fail(error.name === 'NotAllowedError' ? msg.camera.playbackBlocked : cameraError(error));
      });
  }

  function schedule() {
    frame = video.requestVideoFrameCallback(capture);
  }

  function receivedFrame(now) {
    lastFrame = now;
    missingVideo = false;
    if (!cameraReady) {
      cameraReady = true;
      onCameraReady();
    }
  }

  function updateDimensions(nextWidth, nextHeight) {
    if (width !== nextWidth || height !== nextHeight) {
      width = nextWidth;
      height = nextHeight;
      focal = referenceFocalLength;
      reset();
      calibration = null;
      calibrate();
    }
  }

  async function capture(now) {
    frame = null;
    if (document.hidden || track.muted) {
      schedule();
      return;
    }
    let source;
    try {
      receivedFrame(now);
      onPreviewFrame(now);
      if (!detector) return;
      source = await createImageBitmap(video, { colorSpaceConversion: 'none' });
      if (
        stopped ||
        document.hidden ||
        track.muted ||
        source.width !== video.videoWidth ||
        source.height !== video.videoHeight
      )
        return;
      updateDimensions(source.width, source.height);
      if (calibration?.state === 'pending' && !control.pinched) {
        focal = calibration.result.focalLength;
        reset();
        reportFov({ state: 'done' });
      }
      calibrator?.sample(source, now);
      if (resetDetector) {
        detector.reset();
        resetDetector = false;
      }
      const attempt = generation;
      detecting = true;
      const [hand] = await detector.detect(source);
      if (
        stopped ||
        attempt !== generation ||
        document.hidden ||
        track.muted ||
        video.videoWidth !== width ||
        video.videoHeight !== height
      )
        return;
      if (!ready) {
        ready = true;
        onFrame();
        if (stopped) return;
        calibrate();
        calibrator?.sample(source, now);
      }
      if (performance.now() - now > Math.max(450, control.frameInterval * 3)) return;
      const sample = measureHand(hand, width, height, previous, focal);
      if (sample) {
        previous = { landmarks: hand.landmarks, width, height };
        lastHand = now;
      }
      const changed = control.update(sample, now);
      onPose(control, changed, hand?.landmarks, now, width, height);
    } catch (error) {
      if (!stopped) fail(cameraError(error));
    } finally {
      source?.close();
      detecting = false;
      if (stopped) disposeDetector();
      else schedule();
    }
  }

  function startupFailure() {
    if (detecting) return msg.camera.frameTimeout;
    if (track.muted) return msg.camera.background;
    if (cameraReady) return msg.camera.noUsableFrames;
    return msg.camera.displayFailed;
  }

  async function load() {
    onFov({ state: 'waiting', degrees: referenceHorizontalFov });
    try {
      if (!navigator.gpu) throw new Error(msg.camera.noWebGPU);
      const loaded = await createHandDetector(1);
      if (stopped) {
        loaded.dispose();
        return;
      }
      detector = loaded;
      modelReadyAt = performance.now();
      onModelReady();
    } catch (error) {
      if (stopped) return;
      if (!onModelError) return fail(cameraError(error));
      onModelError(cameraError(error));
    }
  }
  document.addEventListener('visibilitychange', resumePlayback);
  resumePlayback();
  schedule();
  timer = setInterval(() => {
    const now = performance.now();
    if (!ready) {
      if (
        !document.hidden &&
        ((!cameraReady && now - startedAt > startupTimeout) ||
          (detector && now - modelReadyAt > startupTimeout))
      )
        fail(startupFailure());
      return;
    }
    if (now - lastHand > Math.max(650, 4 * control.frameInterval) && lastHand !== -Infinity) reset('lost');
    if (now - lastFrame > Math.max(1000, 4 * control.frameInterval)) {
      if (!missingVideo) {
        reset('lost');
        missingVideo = true;
      }
      if (detector) onPose(control, false);
    } else if (detector && !control.pose) onPose(control, false);
  }, 180);
  void load();
  return {
    stop,
    calibrate,
    hold() {
      control.anchor = null;
    },
  };
}
