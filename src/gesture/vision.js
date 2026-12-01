import { measureHand, RelativeHandControl } from './tracking.js';
import { horizontalFov, referenceFocalLength, referenceHorizontalFov } from './camera-geometry.js';
import { calibrateCamera } from './focal-calibration.js';
import { cameraError } from './camera.js';

const weightsUrl = `${import.meta.env.BASE_URL}assets/handpose/micro-handpose-0.3.0/`;

const frameCallbackTimeout = 450;
const directCaptureDelay = 1000;
const firstBitmapTimeout = 900;
const startupTimeout = 8000;

function waitForFirstBitmap(pending) {
  let expired = false, timer;
  const bitmap = pending.then((image) => {
    if (!expired) return image;
    image.close();
    return null;
  });
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => { expired = true; resolve(null); }, firstBitmapTimeout);
  });
  return Promise.race([bitmap, deadline]).finally(() => clearTimeout(timer));
}

export function createGestureVision({ video, onCameraReady, onModelReady, onFov, onPose, onError, onFrame, onPreviewFrame }) {
  const control = new RelativeHandControl();
  const [track] = video.srcObject.getVideoTracks();
  let stopped = false, detector, detecting = false, frame, timer, calibrator, calibration;
  let useVideoFrame = Boolean(video.requestVideoFrameCallback && video.cancelVideoFrameCallback);
  let frameRequestedAt, ready = false, cameraReady = false, modelReadyAt, captureContext;
  let directAttempted = false, directCapture, directError, playbackError;
  let width = 0, height = 0, focal = referenceFocalLength, previous = null;
  let mediaTime = NaN, decodedFrames, submittedVideoFrame = false;
  let startedAt = performance.now(), lastFrame = startedAt, lastHand = -Infinity;
  let generation = 0, resetDetector = false, missingVideo = false;

  function reportFov(result) {
    calibration = result;
    onFov({ ...result, degrees: horizontalFov(focal) });
  }

  function calibrate() {
    if (stopped || !ready) return;
    calibrator?.stop();
    reportFov({ state: 'sampling', attempted: 0 });
    try { calibrator = calibrateCamera(width, height, reportFov); }
    catch (error) { console.error('无法启动视场角校准', error); reportFov({ state: 'failed' }); }
  }

  function reset(state = 'searching') {
    control.resetTracking(state);
    generation++;
    resetDetector = true;
    previous = null;
    lastHand = -Infinity;
  }

  function cancelFrame() {
    if (frame == null) return;
    if (useVideoFrame && !directCapture) video.cancelVideoFrameCallback(frame);
    else cancelAnimationFrame(frame);
    frame = null;
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    cancelFrame();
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
    if (video.paused) {
      video.play().then(() => { playbackError = null; }, (error) => { playbackError = error; });
    }
  }

  function schedule() {
    frameRequestedAt = performance.now();
    frame = useVideoFrame && !directCapture
      ? video.requestVideoFrameCallback(capture)
      : requestAnimationFrame(capture);
  }

  function acceptVideoFrame(now, metadata) {
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth || !video.videoHeight) return false;
    if (!metadata) {
      const time = video.currentTime;
      const frames = video.getVideoPlaybackQuality?.().totalVideoFrames;
      if (time === mediaTime && frames === decodedFrames && (!detector || submittedVideoFrame)) return false;
      mediaTime = time;
      decodedFrames = frames;
    }
    receivedFrame(now);
    onPreviewFrame(video, now);
    return true;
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

  async function capture(now, metadata) {
    if (stopped) return;
    frame = null;
    if (document.hidden || track.muted) { schedule(); return; }
    const direct = directCapture;
    if (direct ? cameraReady && !detector : !acceptVideoFrame(now, metadata) || !detector) { schedule(); return; }

    let bitmap;
    try {
      let source;
      if (direct) {
        try { bitmap = await direct.grabFrame(); }
        catch (error) {
          if (!stopped) {
            directError = error;
            directCapture = null;
            onPreviewFrame(null);
          }
          return;
        }
        if (stopped || document.hidden || track.muted || !bitmap.width || !bitmap.height) return;
        now = performance.now();
        receivedFrame(now);
        onPreviewFrame(bitmap, now);
        source = bitmap;
        if (!detector) return;
      } else {
        submittedVideoFrame = true;
        const { videoWidth, videoHeight } = video;
        if (!captureContext) {
          let captureError;
          try {
            const pending = createImageBitmap(video, { colorSpaceConversion: 'none' });
            bitmap = await (ready ? pending : waitForFirstBitmap(pending));
          } catch (error) { captureError = error; }
          if (stopped) return;
          if (!bitmap) {
            captureContext = document.createElement('canvas').getContext('2d', { alpha: false });
            if (!captureContext) throw captureError ?? new Error('无法读取摄像头画面');
          }
        }
        if (stopped || document.hidden || track.muted || video.videoWidth !== videoWidth || video.videoHeight !== videoHeight) return;
        source = bitmap;
        if (captureContext) {
          source = captureContext.canvas;
          if (source.width !== videoWidth) source.width = videoWidth;
          if (source.height !== videoHeight) source.height = videoHeight;
          captureContext.drawImage(video, 0, 0, videoWidth, videoHeight);
        }
        if (source.width !== videoWidth || source.height !== videoHeight) return;
      }

      updateDimensions(source.width, source.height);
      if (calibration?.state === 'pending' && !control.pinched) {
        focal = calibration.result.focalLength;
        reset();
        reportFov({ state: 'done' });
      }
      calibrator?.sample(source, now);
      if (resetDetector) { detector.reset(); resetDetector = false; }
      const attempt = generation;
      detecting = true;
      const [hand] = await detector.detect(source);
      if (stopped || attempt !== generation || document.hidden || track.muted || !direct && (video.videoWidth !== width || video.videoHeight !== height)) return;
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
      bitmap?.close();
      detecting = false;
      if (stopped) disposeDetector();
      else schedule();
    }
  }

  function startupFailure() {
    console.warn('手势相机未能就绪', {
      trackState: track.readyState, muted: track.muted, playbackState: video.readyState,
      paused: video.paused, width: video.videoWidth, height: video.videoHeight,
      directAttempted, directError, playbackError,
    });
    if (detecting) return '手势模型首帧推理超时，请重试';
    if (track.muted) return '相机已授权，但摄像头当前没有供帧。请保持页面在前台，或切换摄像头重试';
    if (playbackError?.name === 'NotAllowedError') return '浏览器阻止了相机起播，请点击前置或后置摄像头重试';
    if (directAttempted) return '已连接摄像头，但未能从相机轨道读取画面，请切换摄像头重试';
    if (cameraReady) return '相机已启动，但未能读取可用于推理的画面，请重试';
    return '已连接摄像头，但浏览器未呈现画面，请切换摄像头重试';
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
      modelReadyAt = performance.now();
      onModelReady();
    } catch (error) {
      if (!stopped) fail(cameraError(error));
    }
  }
  document.addEventListener('visibilitychange', resumePlayback);
  resumePlayback();
  schedule();
  timer = setInterval(() => {
    const now = performance.now();
    if (!document.hidden && frame != null && !directCapture) {
      if (!directAttempted && typeof ImageCapture === 'function' && now - lastFrame > directCaptureDelay) {
        directAttempted = true;
        try {
          const capture = new ImageCapture(track);
          cancelFrame();
          directCapture = capture;
          reset('lost');
          width = height = 0;
          schedule();
        } catch (error) { directError = error; }
      } else if (useVideoFrame && now - frameRequestedAt > frameCallbackTimeout) {
        cancelFrame();
        useVideoFrame = false;
        schedule();
      }
    }
    if (!ready) {
      if (!document.hidden && (!cameraReady && now - startedAt > startupTimeout || detector && now - modelReadyAt > startupTimeout)) fail(startupFailure());
      return;
    }
    if (now - lastHand > Math.max(650, 4 * control.frameInterval) && lastHand !== -Infinity) reset('lost');
    if (now - lastFrame > Math.max(1000, 4 * control.frameInterval)) {
      if (!missingVideo) { reset('lost'); missingVideo = true; }
      if (detector) onPose(control, false);
    } else if (detector && !control.pose) onPose(control, false);
  }, 180);
  void load();
  return { stop, calibrate, hold() { control.anchor = null; } };
}
