import { Euler, MathUtils } from 'three';
import weightsPath from 'virtual:handpose-weights';
import { createGestureRecorder } from './annotation.js';
import { listenWhileHeld } from './keyboard.js';
import { createCubeScene } from './scene.js';
import { RelativeHandControl, fingerChains, gripThresholds, measureHand } from './tracking.js';
import './style.css';

const element = (id) => document.getElementById(id);
const video = element('video');
const skeleton = element('skeleton');
const ctx = skeleton.getContext('2d');
const status = element('grip-status');
const cameraButton = element('camera-toggle');
const cameraIdle = element('camera-idle');
const cameraMessage = element('camera-message');
const fps = element('frame-rate');
const grip = element('grip-pointer');
const gripSource = element('grip-source');
const poseSource = element('pose-source');
const translation = element('translation');
const rotation = element('rotation');
const fingers = fingerChains.map((_, i) => [element(`finger-${i}`), element(`quality-${i}`)]);
const control = new RelativeHandControl();
const recorder = createGestureRecorder({
  toggle: element('annotation-toggle'), download: element('annotation-download'),
  count: element('annotation-count'), label: element('annotation-label'),
});
const angles = new Euler();
const statusText = {
  waiting: '等待摄像头', loading: '启动中', searching: '等待手掌', ready: '未撮拢',
  holding: '撮拢 · 相对跟踪中', lost: '等待手掌恢复', fitting: '已检测到手掌 · 等待位姿恢复',
};
const keyboardStatusText = { ready: '按住 F 抓取', holding: 'F 已按住 · 相对跟踪中' };

let active = null;
let scene = null;
let shownState = '';
let shownText = '';
try {
  scene = createCubeScene(element('scene'));
} catch (error) {
  console.error(error);
  element('render-error').hidden = false;
  element('reset-view').disabled = true;
  cameraButton.disabled = true;
}

const directions = [...document.querySelectorAll('input[data-motion][data-axis]')];
const directionKey = 'metalbrew.handpose.axis-directions';
let savedDirections = '';
try { savedDirections = localStorage.getItem(directionKey) ?? ''; } catch {}
directions.forEach((input, index) => {
  const { motion, axis } = input.dataset;
  input.checked = savedDirections[index] === '1';
  control.setDirection(motion, Number(axis), input.checked);
  input.addEventListener('change', () => {
    control.setDirection(motion, Number(axis), input.checked);
    try { localStorage.setItem(directionKey, directions.map((direction) => direction.checked ? '1' : '0').join('')); } catch {}
  });
});

element('grip-meter').style.setProperty('--release', `${100 * gripThresholds.release}%`);
element('grip-meter').style.setProperty('--engage', `${100 * gripThresholds.engage}%`);

function showState(state) {
  const text = (control.keyboardMode && keyboardStatusText[state]) || statusText[state];
  if (state === shownState && text === shownText) return;
  shownState = state;
  shownText = text;
  status.dataset.state = state;
  status.textContent = text;
}

function drawLandmarks(landmarks, sample) {
  ctx.clearRect(0, 0, skeleton.width, skeleton.height);
  if (!landmarks) return;
  const { width, height } = skeleton;
  const palette = ['#e2c9ff', '#78e9c1', '#78e9c1', '#8fcdfb', '#8fcdfb'];
  function bone(a, b) {
    ctx.beginPath();
    ctx.moveTo((1 - landmarks[a].x) * width, landmarks[a].y * height);
    ctx.lineTo((1 - landmarks[b].x) * width, landmarks[b].y * height);
    ctx.stroke();
  }
  ctx.lineWidth = Math.max(2, width / 240);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#e2fff4';
  ctx.globalAlpha = .68;
  for (const i of [1, 5, 9, 13, 17]) bone(0, i);
  for (const [a, b] of [[5, 9], [9, 13], [13, 17]]) bone(a, b);
  fingerChains.forEach((chain, i) => {
    ctx.strokeStyle = ctx.fillStyle = palette[i];
    ctx.globalAlpha = .26 + .74 * (sample?.votes[i]?.reliability ?? .2);
    chain.slice(1).forEach((joint, k) => bone(chain[k], joint));
    for (const joint of chain) {
      ctx.beginPath();
      ctx.arc((1 - landmarks[joint].x) * width, landmarks[joint].y * height, ctx.lineWidth * (joint === chain[3] ? 1.38 : .92), 0, 2 * Math.PI);
      ctx.fill();
    }
  });
  ctx.globalAlpha = 1;
}

function showSample(sample) {
  const closure = sample?.closure;
  const hasClosure = closure != null;
  grip.hidden = !hasClosure;
  if (hasClosure) grip.style.left = `${closure * 100}%`;
  element('closure').value = hasClosure ? `${Math.round(closure * 100)}%` : '—';
  fingers.forEach(([meter, quality], i) => {
    const vote = sample?.votes[i];
    meter.value = vote?.closure ?? 0;
    meter.style.opacity = vote ? .35 + .65 * vote.reliability : .3;
    quality.value = vote ? `${Math.round(vote.reliability * 100)}%` : '—';
  });
}

function showPose() {
  const palm = poseSource.value === 'palm';
  const position = palm ? control.pose?.position : control.translation;
  const orientation = palm ? control.pose?.quaternion : control.rotation;
  const triplet = (x, y, z, scale) => [x, y, z].map((v) => (Math.abs(v * scale) < .05 ? 0 : v * scale).toFixed(1)).join(' / ');
  const xyz = position ? triplet(position.x, position.y, position.z, 100) : '— / — / —';
  if (translation.textContent !== xyz) translation.textContent = xyz;
  if (orientation) angles.setFromQuaternion(orientation);
  const rxyz = orientation ? triplet(angles.x, angles.y, angles.z, MathUtils.RAD2DEG) : '— / — / —';
  if (rotation.textContent !== rxyz) rotation.textContent = rxyz;
}

function stopCamera(message = '摄像头未开启', failed = false) {
  const run = active;
  active = null;
  recorder.setAvailable(null);
  run?.stream?.getTracks().forEach((track) => track.stop());
  if (run?.frame != null) {
    if (video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(run.frame);
    else cancelAnimationFrame(run.frame);
  }
  if (run && !run.inFlight) run.detector?.dispose();
  video.srcObject = null;
  cameraIdle.hidden = false;
  cameraMessage.textContent = message;
  cameraIdle.classList.toggle('failed', failed);
  element('camera-toggle-label').textContent = '开启摄像头';
  fps.textContent = '— FPS';
  control.resetTracking();
  drawLandmarks(null);
  showSample(null);
  showState('waiting');
}

function cameraError(error) {
  if (error.name === 'NotAllowedError') return '摄像头权限被拒绝。请在浏览器中允许摄像头访问。';
  if (error.name === 'NotFoundError') return '未找到摄像头。连接摄像头后重试。';
  if (error.name === 'NotReadableError') return '无法读取摄像头。检查摄像头是否被其他应用占用。';
  if (/WebGPU|GPU adapter/i.test(error.message)) return 'WebGPU 不可用。请检查浏览器和硬件加速设置。';
  return error.message || '启动失败，请检查摄像头与浏览器。';
}

function schedule(run) {
  const callback = (now) => capture(run, now);
  run.frame = video.requestVideoFrameCallback ? video.requestVideoFrameCallback(callback) : requestAnimationFrame(callback);
}

async function capture(run, now) {
  if (active !== run) return;
  run.frame = null;
  if (document.hidden || video.readyState < 2 || video.currentTime === run.videoTime) {
    schedule(run);
    return;
  }
  if (run.reset) {
    run.detector.reset();
    run.reset = false;
  }
  run.inFlight = true;
  run.videoTime = video.currentTime;
  const annotation = recorder.capture(performance.now(), run.videoTime);
  let bitmap;
  try {
    bitmap = await createImageBitmap(video, { colorSpaceConversion: 'none' });
    if (active !== run || run.reset) return;
    const { width, height } = bitmap;
    const [hand] = await run.detector.detect(bitmap);
    if (active !== run || run.reset) return;
    const sample = measureHand(hand, width, height, run.previous);
    const observedAt = performance.now();
    run.previous = sample ? { landmarks: hand.landmarks, width, height } : null;
    control.update(sample, observedAt);
    recorder.append(annotation, width, height, hand, sample, control.pinched);
    if (sample) {
      run.lastObservation = observedAt;
      if (skeleton.width !== width || skeleton.height !== height) {
        skeleton.width = width;
        skeleton.height = height;
      }
      drawLandmarks(hand.landmarks, sample);
      showSample(sample);
    }
    if (now - run.lastFrame > 0) {
      const interval = now - run.lastFrame;
      run.frameInterval = run.frameInterval ? .80 * run.frameInterval + .20 * interval : interval;
      fps.textContent = `${Math.round(1000 / run.frameInterval)} FPS`;
    }
    run.lastFrame = now;
  } catch (error) {
    if (active === run) {
      console.error(error);
      stopCamera(cameraError(error), true);
    }
  } finally {
    bitmap?.close();
    run.inFlight = false;
    if (active === run) schedule(run);
    else run.detector.dispose();
  }
}

async function startCamera() {
  if (!window.isSecureContext) {
    stopCamera('请通过 localhost 或受信任的 HTTPS 打开页面。', true);
    return;
  }
  if (!navigator.gpu) {
    stopCamera('此浏览器未启用 WebGPU。请检查浏览器和硬件加速设置。', true);
    return;
  }
  const run = {
    stream: null, detector: null, frame: null, inFlight: false, previous: null,
    lastObservation: null, lastFrame: NaN, frameInterval: 0,
  };
  active = run;
  control.resetTracking('loading');
  cameraIdle.classList.remove('failed');
  cameraMessage.textContent = '请允许浏览器访问摄像头';
  element('camera-toggle-label').textContent = '关闭摄像头';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
    });
    if (active !== run) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    run.stream = stream;
    stream.getVideoTracks()[0].addEventListener('ended', () => {
      if (active === run) stopCamera('摄像头已断开。重新连接后重试。', true);
    });
    video.srcObject = stream;
    cameraMessage.textContent = '正在加载 micro-handpose 模型';
    await video.play();
    if (active !== run) return;
    const { createHandpose, LANDMARK_NAMES } = await import('@svenflow/micro-handpose');
    if (active !== run) return;
    const detector = await createHandpose({ weightsUrl: weightsPath, maxHands: 1, scoreThreshold: .44 });
    if (active !== run) {
      detector.dispose();
      return;
    }
    run.detector = detector;
    control.resetTracking('searching');
    cameraIdle.hidden = true;
    recorder.setAvailable(LANDMARK_NAMES);
    schedule(run);
  } catch (error) {
    if (active === run) {
      console.error(error);
      stopCamera(cameraError(error), true);
    }
  }
}

cameraButton.addEventListener('click', () => active ? stopCamera() : startCamera());
function applyGripSource() {
  control.setKeyboardMode(gripSource.value === 'keyboard');
}
applyGripSource();
gripSource.addEventListener('change', applyGripSource);
listenWhileHeld('KeyF', () => Boolean(active?.detector) && control.keyboardMode, (held) => control.setKeyHeld(held));
element('reset-cube').addEventListener('click', () => control.resetCube());
element('reset-view').addEventListener('click', () => scene?.resetView());
poseSource.addEventListener('change', () => {
  element('position-label').textContent = poseSource.value === 'palm' ? '位置' : '位移';
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden || !active?.detector) return;
  recorder.stop();
  active.reset = true;
  active.previous = null;
  active.lastObservation = null;
  active.lastFrame = NaN;
  active.frameInterval = 0;
  fps.textContent = '— FPS';
  control.resetTracking('searching');
  drawLandmarks(null);
  showSample(null);
});
window.addEventListener('pagehide', () => stopCamera());

function frame(now) {
  const state = control.tick(now);
  if (active?.lastObservation != null && now - active.lastObservation > Math.max(180, 2.5 * active.frameInterval)) {
    active.lastObservation = null;
    drawLandmarks(null);
    showSample(null);
  }
  const detected = active?.lastObservation != null;
  showState(detected && (state === 'searching' || state === 'lost') ? 'fitting' : state);
  showPose();
  scene?.render(control.translation, control.rotation);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
