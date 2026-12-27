import { msg } from '../locales/index.js';
import FlipCamera from '@icon-park/svg/es/icons/FlipCamera';
import Camera from '@icon-park/svg/es/icons/Camera';
import { icon, statusDot } from '../ui/lite-icons.js';
import { createPeer } from '../phone/peer.js';
import { POSE_BYTES, STALE_MS, writePose } from '../phone/pose.js';
import { createMobileShell, mobileConnection, mobileEnded } from '../phone/mobile-shell.js';
import { readPhonePairing, phoneDeviceName } from '../phone/pairing.js';
import { cameraError, stopStream } from './camera.js';
import { openCamera } from '../vision/camera-access.js';
import { cameraPreview, bindCameraPreview } from './camera-preview.js';
import { gestureGlyph } from './graphics.js';
import { handPreviewBytes, writeHandPreview } from './hand-preview-packet.js';
import { cameraFeedback, bindCameraFeedback } from './status.js';
import { createGestureVision } from './vision.js';
import './mobile-camera.css';

const root = document.querySelector('#phone-app');
createMobileShell(
  root,
  `${mobileConnection}${mobileEnded}
  <section class="mobile-camera" aria-label="${msg.mobile.camera}">
    <h1>${msg.mobile.cameraWithIcon(icon('phone', 26))}</h1>
    ${cameraPreview({ label: msg.mobile.cameraFeed, overlay: true })}
    <div class="choice-group mobile-camera-sources" role="group" aria-label="${msg.mobile.switchCamera}">
      <button type="button" data-facing="user" aria-pressed="true">${msg.mobile.front(gestureGlyph(FlipCamera, 20))}</button>
      <button type="button" data-facing="environment" aria-pressed="false">${msg.mobile.rear(gestureGlyph(Camera, 19))}</button>
    </div>${cameraFeedback}
  </section>`,
);

const get = (id) => root.querySelector(`#${id}`);
const { room, token } = readPhonePairing();
const preview = bindCameraPreview(root.querySelector('.gesture-preview'));
const { video } = preview;
const section = root.querySelector('.mobile-camera');
const feedback = bindCameraFeedback(section.querySelector('.gesture-status'));
const sourceButtons = [...root.querySelectorAll('[data-facing]')];
const dot = get('connection-dot');
const poseView = new DataView(new ArrayBuffer(POSE_BYTES));
const handView = new DataView(new ArrayBuffer(handPreviewBytes));
const poseAndHandView = new DataView(new ArrayBuffer(POSE_BYTES + handPreviewBytes));
let peer,
  stream,
  vision,
  wakeLock,
  sequence = 0,
  facing = 'user';
let connected = false,
  ended = false;
let epoch = 0,
  activeEpoch = 0,
  poseSequence = 0,
  lastPing = -Infinity,
  clockOffset = null;
let handSequence = 0,
  lastHandSent = -Infinity,
  canPreviewHand = false;

get('computer-name').textContent = room?.slice(0, 6) || '';
function updateConnection() {
  dot.innerHTML = statusDot(connected ? 'green' : ended ? 'red' : 'yellow');
  get('connection-label').textContent = connected
    ? msg.common.connected
    : ended
      ? msg.common.disconnected
      : msg.common.connecting;
  get('disconnect').disabled = !connected;
  get('session-ended').hidden = !ended;
  section.hidden = ended;
  sourceButtons.forEach((button) => {
    button.disabled = !connected;
  });
}
function clearCamera() {
  vision?.stop();
  vision = null;
  stopStream(stream);
  stream = video.srcObject = null;
  activeEpoch = 0;
  preview.clear();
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
  if (!connected || document.hidden || (wakeLock && !wakeLock.released) || !navigator.wakeLock) return;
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
  const opened = Boolean(stream);
  clearCamera();
  preview.state('missing', opened ? msg.camera.noFeed : undefined);
  feedback.error(reason);
  peer.send({ type: 'camera', state: 'failed', sequence: attempt, opened, reason });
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
    next = await openCamera({ facingMode: { exact: value } });
    if (sequence !== attempt) return;
    const [track] = next.getVideoTracks();
    stream = video.srcObject = next;
    track.onended = () => failCamera(attempt, msg.camera.noFrames);
    const complete = (step) => {
      if (sequence === attempt && preview.complete(step))
        peer.send({ type: 'camera-step', sequence: attempt, step });
    };
    vision = createGestureVision({
      video,
      onCameraReady() {
        complete('environment');
      },
      onModelReady() {
        complete('model');
      },
      onFrame() {
        complete('ready');
      },
      onPreviewFrame: preview.showFrame,
      onFov(result) {
        if (sequence !== attempt || result.state === 'waiting') return;
        feedback.fov(result);
        peer.send({ type: 'camera-fov', sequence: attempt, state: result.state, degrees: result.degrees });
      },
      onPose(control, changed, landmarks, observedAt, width, height) {
        if (sequence !== attempt) return;
        if (landmarks || !control.pose) preview.drawHand(landmarks, width, height);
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
        if (clockOffset === null) return;
        const time = observedAt + clockOffset;
        let pose;
        if (pinched && changed) {
          const { position, quaternion } = control.pose;
          pose = writePose(poseView, attempt, activeEpoch, ++poseSequence, time, quaternion, position);
        }
        if (canPreviewHand && landmarks && now - lastHandSent >= 1000 / 18) {
          lastHandSent = now;
          const view = pose ? poseAndHandView : handView;
          peer.pose(writeHandPreview(view, attempt, ++handSequence, time, width, height, landmarks, pose));
        } else if (pose) peer.pose(pose);
      },
      onError(reason) {
        failCamera(attempt, reason);
      },
    });
  } catch (error) {
    failCamera(attempt, cameraError(error));
  } finally {
    if (stream !== next) stopStream(next);
    if (sequence === attempt) updateConnection();
  }
}

function control(message) {
  if (message.type === 'bye') finish(msg.mobile.cameraEnded);
  else if (message.type === 'recalibrate' && message.sequence === sequence) vision?.calibrate();
  else if (message.type === 'pong' && message.time === lastPing && Number.isFinite(message.desktop)) {
    const now = performance.now();
    if (now - lastPing < STALE_MS) {
      clockOffset = message.desktop - (lastPing + now) / 2;
      canPreviewHand = message.handPreview === true;
    }
  }
}

sourceButtons.forEach((button) => {
  button.onclick = () => selectCamera(button.dataset.facing);
});
section.querySelector('[data-gesture-calibrate]').onclick = () => vision?.calibrate();
get('disconnect').onclick = () => finish(msg.mobile.cameraLost);
window.addEventListener('pagehide', () => {
  finish(msg.mobile.pageLeft);
  preview.dispose();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void keepAwake();
});
updateConnection();
if (!room || !token) finish(msg.mobile.cameraInstructions);
else {
  try {
    peer = createPeer({
      role: 'phone',
      room,
      token,
      onControl: control,
      onStatus: finish,
      onClose: finish,
      onOpen() {
        connected = true;
        updateConnection();
        peer.send({ type: 'hello', name: phoneDeviceName() });
        syncClock();
        void keepAwake();
        void selectCamera(facing);
      },
    });
  } catch (error) {
    finish(cameraError(error));
  }
}
