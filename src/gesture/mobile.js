import FlipCamera from '@icon-park/svg/es/icons/FlipCamera';
import Camera from '@icon-park/svg/es/icons/Camera';
import { icon, statusDot, createPeer, POSE_BYTES, STALE_MS, writePose } from '../runtime.js';
import { createMobileShell, mobileConnection, mobileEnded } from '../mobile-shell.js';
import { readPhonePairing, phoneDeviceName } from '../phone-pairing.js';
import { cameraError, openGestureCamera, stopStream } from './camera.js';
import { cameraPreview, bindCameraPreview } from './camera-preview.js';
import { gestureGlyph } from './graphics.js';
import { bindHandOverlay } from './hand-overlay.js';
import { cameraFeedback, bindCameraFeedback } from './status.js';
import { createGestureVision } from './vision.js';
import './mobile-camera.css';

const root = document.querySelector('#phone-app');
createMobileShell(root, `${mobileConnection}${mobileEnded}
  <section class="mobile-camera" aria-label="手机相机">
    <h1>${icon('phone', 26)}手机相机</h1>
    ${cameraPreview({ label: '手机相机画面', overlay: true })}
    <div class="mobile-camera-sources" role="group" aria-label="切换摄像头">
      <button type="button" data-facing="user" aria-pressed="true">${gestureGlyph(FlipCamera, 20)}前置摄像头</button>
      <button type="button" data-facing="environment" aria-pressed="false">${gestureGlyph(Camera, 19)}后置摄像头</button>
    </div>${cameraFeedback}
  </section>`);

const get = (id) => root.querySelector(`#${id}`);
const { room, token } = readPhonePairing();
const preview = bindCameraPreview(root.querySelector('.gesture-preview'));
const { video } = preview;
const section = root.querySelector('.mobile-camera');
const draw = bindHandOverlay(section.querySelector('canvas'), video);
const feedback = bindCameraFeedback(section.querySelector('.gesture-status'));
const sourceButtons = [...root.querySelectorAll('[data-facing]')];
const dot = get('connection-dot');
const poseView = new DataView(new ArrayBuffer(POSE_BYTES));
let peer, stream, vision, wakeLock, sequence = 0, facing = 'user';
let connected = false, ended = false;
let epoch = 0, activeEpoch = 0, poseSequence = 0, lastPing = -Infinity, clockOffset = null;

get('computer-name').textContent = room?.slice(0, 6) || '';
function updateConnection() {
  dot.innerHTML = statusDot(connected ? 'green' : ended ? 'red' : 'yellow');
  get('connection-label').textContent = connected ? '已连接' : ended ? '已断开' : '正在连接';
  get('disconnect').disabled = !connected;
  get('session-ended').hidden = !ended;
  section.hidden = ended;
  sourceButtons.forEach((button) => { button.disabled = !connected; });
}
function clearCamera() {
  vision?.stop();
  vision = null;
  stopStream(stream);
  stream = video.srcObject = null;
  activeEpoch = 0;
  draw(null);
  preview.active(false);
  feedback.fov(null);
}

function finish(reason) {
  if (ended) return;
  ended = true;
  connected = false;
  sequence++;
  peer?.close();
  peer = null;
  clearCamera();
  void wakeLock?.release();
  updateConnection();
  get('session-ended').querySelector('p').textContent = reason;
}

async function keepAwake() {
  if (!connected || document.hidden || wakeLock && !wakeLock.released || !navigator.wakeLock) return;
  try {
    const lock = await navigator.wakeLock.request('screen');
    if (connected) wakeLock = lock;
    else await lock.release();
  } catch {}
}

function syncClock(now = performance.now()) {
  if (peer.send({ type: 'ping', time: now })) lastPing = now;
}

function failCamera(attempt, reason) {
  if (sequence !== attempt || !connected) return;
  clearCamera();
  preview.state('missing');
  feedback.error(reason);
  peer.send({ type: 'camera', state: 'failed', sequence: attempt, reason });
}

async function selectCamera(value) {
  if (!connected) return;
  const attempt = ++sequence;
  facing = value;
  sourceButtons.forEach((button) => {
    button.disabled = true;
    button.setAttribute('aria-pressed', String(button.dataset.facing === value));
  });
  clearCamera();
  feedback.error('');
  preview.state('loading');
  preview.mirror(value === 'user');
  peer.send({ type: 'camera', state: 'loading', sequence: attempt, mirrored: value === 'user' });
  let next;
  try {
    next = await openGestureCamera({ exact: value });
    if (sequence !== attempt) return;
    const [track] = next.getVideoTracks();
    stream = video.srcObject = next;
    track.onended = () => failCamera(attempt, '');
    await video.play();
    if (sequence !== attempt || stream !== next) return;
    const complete = (step) => {
      if (sequence === attempt && preview.complete(step)) peer.send({ type: 'camera-step', sequence: attempt, step });
    };
    complete('environment');
    vision = createGestureVision({
      video,
      onModelReady() { complete('model'); },
      onFrame() { complete('ready'); },
      onFov(result) {
        if (sequence !== attempt || result.state === 'waiting') return;
        feedback.fov(result);
        peer.send({ type: 'camera-fov', sequence: attempt, state: result.state, degrees: result.degrees });
      },
      onPose(control, changed, landmarks, observedAt) {
        if (sequence !== attempt) return;
        if (landmarks || !control.pose) draw(landmarks);
        const pinched = Boolean(control.pinched && control.pose);
        if (pinched !== Boolean(activeEpoch)) {
          if (pinched) activeEpoch = ++epoch;
          else {
            peer.send({ type: 'release', sequence: attempt, epoch: activeEpoch });
            activeEpoch = 0;
          }
          preview.active(pinched);
        }
        const now = performance.now();
        if (now - lastPing >= (clockOffset === null ? 1000 : 30000)) syncClock(now);
        if (pinched && changed && clockOffset !== null) {
          const { position, quaternion } = control.pose;
          peer.pose(writePose(poseView, attempt, activeEpoch, ++poseSequence, observedAt + clockOffset, quaternion, position));
        }
      },
      onError(reason) { failCamera(attempt, reason); },
    });
  } catch {
    failCamera(attempt, '');
  } finally {
    if (stream !== next) stopStream(next);
    if (sequence === attempt) updateConnection();
  }
}

function control(message) {
  if (message.type === 'bye') finish('电脑已结束相机会话，请重新扫码');
  else if (message.type === 'recalibrate' && message.sequence === sequence) vision?.calibrate();
  else if (message.type === 'pong' && message.time === lastPing && Number.isFinite(message.desktop)) {
    const now = performance.now();
    if (now - lastPing < STALE_MS) clockOffset = message.desktop - (lastPing + now) / 2;
  }
}

sourceButtons.forEach((button) => { button.onclick = () => selectCamera(button.dataset.facing); });
section.querySelector('[data-gesture-calibrate]').onclick = () => vision?.calibrate();
get('disconnect').onclick = () => finish('相机已断开，请在电脑上刷新二维码');
window.addEventListener('pagehide', () => finish('手机页面已离开，请重新扫码'));
document.addEventListener('visibilitychange', () => { if (!document.hidden) void keepAwake(); });
updateConnection();
if (!room || !token) finish('请在电脑上选择“使用手势”，打开手机相机配对后扫码。');
else {
  try {
    peer = createPeer({
      role: 'phone', room, token, onControl: control, onStatus: finish, onClose: finish,
      onOpen() {
        connected = true;
        updateConnection();
        peer.send({ type: 'hello', name: phoneDeviceName() });
        syncClock();
        void keepAwake();
        void selectCamera(facing);
      },
    });
  } catch (error) { finish(cameraError(error)); }
}
