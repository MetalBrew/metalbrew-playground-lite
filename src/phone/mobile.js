import { appleMobile } from '../ui/device.js';
import { msg } from '../locales/index.js';
import { Quaternion, Vector3 } from 'three';
import { InertialTracker } from '../imu/tracker.js';
import { icon, statusDot } from '../ui/lite-icons.js';
import { createPeer } from './peer.js';
import { POSE_BYTES, STALE_MS, writePose } from './pose.js';
import { createMobileShell, mobileConnection, mobileEnded } from './mobile-shell.js';
import { readPhonePairing, phoneDeviceName } from './pairing.js';
import { gripTarget } from '../teleop/controls.js';

const screenEvents = screen.orientation || window;
const screenEvent = screen.orientation ? 'change' : 'orientationchange';

class MotionTracker {
  constructor({ onState, onSample }) {
    this.onState = onState;
    this.onSample = onSample;
    this.orientation = new Quaternion();
    this.reference = new Quaternion();
    this.relative = new Quaternion();
    this.position = new Vector3();
    this.lastMotion = 0;
    this.permitted = false;
    this.calibrated = false;
    this.collecting = false;
    this.frames = [];
    this.onMotion = (event) => this.sample(event);
    this.onScreen = () => this.reset(msg.mobile.orientationChanged);
  }
  start() {
    if (this.listening) return;
    if (!window.isSecureContext) {
      this.onState('error', msg.mobile.secureContext);
      return;
    }
    if (!window.DeviceMotionEvent) {
      this.onState('error', msg.mobile.unsupported);
      return;
    }
    window.addEventListener('devicemotion', this.onMotion);
    screenEvents.addEventListener(screenEvent, this.onScreen);
    this.listening = true;
  }
  async enable() {
    this.start();
    if (!this.listening) return;
    const request = window.DeviceMotionEvent.requestPermission;
    if (!this.permitted && request && (await request.call(window.DeviceMotionEvent)) !== 'granted')
      throw new Error(msg.mobile.permissionDenied);
    if (!this.listening) return;
    this.permitted = true;
    if (!this.calibrated) this.onState('uncalibrated');
    clearTimeout(this.permissionTimer);
    this.permissionTimer = setTimeout(() => {
      if (performance.now() - this.lastMotion >= STALE_MS) {
        this.reset();
        this.onState('error', msg.mobile.incomplete);
      }
    }, 2000);
  }
  reset(detail = '') {
    clearTimeout(this.calibrationTimer);
    this.filter = null;
    this.frames = [];
    this.position.set(0, 0, 0);
    this.collecting = this.calibrated = false;
    this.onState(this.permitted ? 'uncalibrated' : 'waiting', detail);
  }
  calibrate() {
    this.reset();
    if (!this.permitted || !this.lastMotion || performance.now() - this.lastMotion > STALE_MS) {
      this.onState('uncalibrated', msg.mobile.retryData);
      return;
    }
    this.collecting = true;
    this.onState('calibrating', msg.mobile.holdStill);
    this.calibrationTimer = setTimeout(() => this.reset(msg.mobile.calibrationFailed), 5000);
  }
  begin(time) {
    this.filter.begin(time);
    this.position.set(0, 0, 0);
  }
  end() {
    this.filter?.end();
    this.position.set(0, 0, 0);
  }
  sample(event) {
    const ag = event.accelerationIncludingGravity,
      gyro = event.rotationRate;
    if (
      document.hidden ||
      !ag ||
      !gyro ||
      ![ag.x, ag.y, ag.z, gyro.alpha, gyro.beta, gyro.gamma].every(Number.isFinite)
    )
      return;
    const now = event.timeStamp > 1e12 ? event.timeStamp - performance.timeOrigin : event.timeStamp;
    const age = performance.now() - now;
    if (now <= this.lastMotion || age > STALE_MS || age < -100) return;
    if ((this.calibrated || this.collecting) && now - this.lastMotion > 120) this.reset(msg.imu.interrupted);
    this.lastMotion = now;
    if (this.permissionTimer) {
      clearTimeout(this.permissionTimer);
      this.permissionTimer = undefined;
    }
    if (!this.permitted) {
      this.permitted = true;
      this.onState('uncalibrated');
    }
    const sign = appleMobile ? -1 : 1;
    const frame = {
      t: now,
      ag: [ag.x * sign, ag.y * sign, ag.z * sign],
      gyro: appleMobile ? [gyro.alpha, gyro.beta, gyro.gamma] : [gyro.beta, gyro.gamma, gyro.alpha],
    };
    if (this.collecting) {
      if (this.frames.length === 4096) {
        this.reset(msg.mobile.invalidSamples);
        return;
      }
      this.frames.push(frame);
      if (now - this.frames[0].t < 3000) return;
      clearTimeout(this.calibrationTimer);
      try {
        this.filter = new InertialTracker(this.frames);
      } catch (error) {
        this.reset(error.message);
        return;
      }
      this.frames = [];
      this.orientation.set(this.filter.q[1], this.filter.q[2], this.filter.q[3], this.filter.q[0]);
      this.reference.copy(this.orientation).invert();
      this.collecting = false;
      this.calibrated = true;
      this.onState('ready', msg.mobile.calibrated);
    } else if (this.calibrated) {
      try {
        this.filter.sample(frame);
      } catch (error) {
        this.reset(error.message);
        return;
      }
    }
    if (!this.calibrated) return;
    const q = this.filter.q;
    this.orientation.set(q[1], q[2], q[3], q[0]);
    this.relative.copy(this.reference).multiply(this.orientation).normalize();
    this.position.fromArray(this.filter.position).applyQuaternion(this.reference);
    this.onSample(now, this.relative, this.position);
  }
  dispose() {
    clearTimeout(this.permissionTimer);
    clearTimeout(this.calibrationTimer);
    window.removeEventListener('devicemotion', this.onMotion);
    screenEvents.removeEventListener(screenEvent, this.onScreen);
    this.filter = null;
    this.frames = [];
    this.listening = false;
    this.collecting = this.calibrated = false;
  }
}

const root = document.querySelector('#phone-app');
const noticeIcon = icon('notice', 40);
createMobileShell(
  root,
  `${mobileEnded}<section id="sensor-permission" class="mobile-permission"><h1>${noticeIcon}<span>${msg.mobile.accessTitle}</span></h1><p id="sensor-description">${msg.mobile.accessBody}</p><button type="button" id="enable-sensors">${msg.mobile.requestAccess}</button></section><section id="sensor-calibration" class="mobile-calibration"><h1>${noticeIcon}<span>${msg.mobile.calibrateTitle}</span></h1><ol><li>${msg.mobile.faceUp}</li><li>${msg.mobile.pointForward}</li></ol><p id="calibration-description" hidden></p><button type="button" id="calibrate-sensors">${msg.mobile.calibrate}</button></section>${mobileConnection}<div class="choice-group mobile-side" role="group" aria-label="${msg.common.chooseHand}">${[0, 1].map((side) => `<button type="button" data-side="${side}" aria-pressed="${side === 0}">${icon('palm', 32)}<span>${side ? msg.common.rightHand : msg.common.leftHand}</span></button>`).join('')}</div><button type="button" id="mobile-grip" class="mobile-grip primary"></button><button type="button" id="hold-control" class="mobile-hold" aria-pressed="false"><span class="hold-grip hold-grip-left" aria-hidden="true">${icon('drag', 28)}${icon('drag', 28)}${icon('drag', 28)}</span><span class="hold-content">${icon('tap', 78)}<strong id="hold-title">${msg.mobile.hold}</strong><span id="hold-label">${msg.mobile.track}</span></span><span class="hold-grip hold-grip-right" aria-hidden="true">${icon('drag', 28)}${icon('drag', 28)}${icon('drag', 28)}</span></button><button type="button" id="recalibrate-sensors" class="mobile-recalibrate" hidden>${msg.mobile.recalibrate}</button><p id="mobile-message" class="mobile-message" role="status" aria-live="polite">${msg.mobile.connectingDesktop}</p>`,
);
const elements = Object.fromEntries(
  [...root.querySelectorAll('[id]')].map((element) => [element.id, element]),
);
const get = (id) => elements[id];
const sideButtons = root.querySelectorAll('[data-side]');
get('connection-dot').innerHTML = statusDot('red');
const connectionDot = get('connection-dot').firstElementChild;
const { room, token } = readPhonePairing();
let peer,
  connected = false,
  ready = false,
  sensorState = 'waiting',
  side = 0,
  grippers = true,
  grips = [false, false];
let held = false,
  activeEpoch = 0,
  pending = 0,
  requestNumber = 0,
  sequence = 0,
  pointer = null;
let ended = !room || !token;
let calibration = 0;
let clockOffset = null,
  lastClockSync = 0,
  wakeLock,
  wakePending = false,
  watchdog;
let sensorDetail = '';
let message = '',
  computer = room ? room.slice(0, 6) : '';
const poseView = new DataView(new ArrayBuffer(POSE_BYTES));
const motion = new MotionTracker({
  onState(state, detail) {
    sensorState = state;
    if (state === 'ready') calibration++;
    else if (held) release();
    sensorDetail = detail || '';
    message = sensorDetail;
    peer?.send({ type: 'sensor', state, calibration });
    if (motion.permitted) void keepAwake();
    update();
  },
  onSample(time, quaternion, position) {
    if (!connected) return;
    if (time - lastClockSync >= 30000) {
      peer.send({ type: 'ping', time });
      lastClockSync = time;
    }
    if (clockOffset !== null)
      peer.pose(
        writePose(poseView, calibration, activeEpoch, ++sequence, time + clockOffset, quaternion, position),
      );
  },
});

function update() {
  const enabled = !!activeEpoch;
  connectionDot.classList.toggle('green', connected);
  connectionDot.classList.toggle('red', !connected);
  get('connection-label').textContent = ended
    ? msg.common.disconnected
    : connected
      ? msg.common.connected
      : msg.common.connecting;
  get('computer-name').textContent = computer;
  get('disconnect').disabled = !connected || ended;
  get('session-ended').hidden = !ended;
  get('session-ended').querySelector('p').textContent = message || msg.mobile.reconnect;
  const authorized = motion.permitted;
  get('sensor-permission').hidden = ended || (authorized && sensorState !== 'error');
  get('enable-sensors').disabled = ended;
  get('sensor-description').textContent = sensorState === 'error' ? message : msg.mobile.accessBody;
  get('enable-sensors').textContent =
    sensorState === 'error' ? msg.mobile.requestAgain : msg.mobile.requestAccess;
  get('sensor-calibration').hidden = ended || sensorState === 'ready';
  get('calibrate-sensors').disabled = ended || !authorized || sensorState === 'calibrating';
  get('calibrate-sensors').textContent =
    sensorState === 'calibrating' ? msg.mobile.calibrating : msg.mobile.calibrate;
  get('calibration-description').textContent = sensorDetail;
  get('calibration-description').hidden = !sensorDetail;
  get('recalibrate-sensors').hidden = ended || sensorState !== 'ready';
  get('recalibrate-sensors').disabled = ended;
  sideButtons.forEach((button) => {
    const selected = Number(button.dataset.side) === side;
    button.setAttribute('aria-pressed', String(selected));
    button.disabled = ended || !connected;
  });
  const grip = get('mobile-grip');
  grip.disabled = ended || !connected || !ready;
  grip.classList.toggle('closed', grips[side]);
  grip.setAttribute('aria-pressed', String(grips[side]));
  const label = `${grips[side] ? msg.mobile.open : msg.mobile.close} <span>${gripTarget(side, grippers)}</span>`;
  if (grip.innerHTML !== label) grip.innerHTML = label;
  get('hold-control').disabled =
    ended || !connected || !ready || sensorState !== 'ready' || clockOffset === null;
  get('hold-control').classList.toggle('tracking', enabled);
  get('hold-control').setAttribute('aria-pressed', String(enabled));
  get('hold-title').textContent = enabled ? '' : held ? msg.mobile.preparing : msg.mobile.hold;
  get('hold-label').textContent = enabled
    ? msg.mobile.tracking
    : held
      ? msg.mobile.settingReference
      : msg.mobile.track;
  get('mobile-message').textContent = ended
    ? ''
    : message ||
      (enabled ? msg.mobile.releaseHint : ready ? msg.mobile.movementHint : msg.mobile.waitingScene);
}

function watchMotion() {
  const remaining = STALE_MS - (performance.now() - motion.lastMotion);
  if (remaining <= 0) release(msg.mobile.lostData);
  else watchdog = setTimeout(watchMotion, remaining);
}

function release(reason = '') {
  clearTimeout(watchdog);
  const wasHeld = held;
  const stoppedRequest = pending;
  held = false;
  motion.end();
  activeEpoch = pending = 0;
  if (wasHeld) peer?.send({ type: 'stop', request: stoppedRequest });
  if (pointer !== null && get('hold-control').hasPointerCapture(pointer))
    get('hold-control').releasePointerCapture(pointer);
  pointer = null;
  if (reason) message = reason;
  update();
}

function control(value) {
  if (ended) return;
  if (value.type === 'state') {
    const oldSide = side;
    side = value.side === 1 ? 1 : 0;
    grips = value.grips.map(Boolean);
    ready = !!value.ready;
    grippers = !!value.grippers;
    computer = value.computer || computer;
    if (!ready || oldSide !== side) release();
    update();
  } else if (value.type === 'begin') {
    if (!held || pending !== value.request) return;
    if (!motion.calibrated || performance.now() - motion.lastMotion > STALE_MS) {
      release(msg.mobile.noData);
      return;
    }
    activeEpoch = value.epoch;
    message = '';
    update();
  } else if (value.type === 'stopped') {
    if (value.request === pending) release(value.reason);
  } else if (value.type === 'rejected') {
    if (value.request === pending) release(value.reason);
  } else if (value.type === 'pong') {
    const now = performance.now();
    const rtt = now - value.time;
    if (value.time === lastClockSync && rtt >= 0 && rtt < STALE_MS && Number.isFinite(value.desktop)) {
      clockOffset = value.desktop - (value.time + now) / 2;
      update();
    }
  } else if (value.type === 'bye') disconnect(msg.mobile.endedByDesktop);
}

function disconnect(reason) {
  ended = true;
  release();
  peer?.send({ type: 'bye' });
  peer?.close();
  peer = null;
  connected = ready = false;
  motion.dispose();
  sensorState = 'waiting';
  message = reason;
  void wakeLock?.release().catch(() => {});
  update();
}

async function keepAwake() {
  if (ended || document.hidden || !navigator.wakeLock || wakePending || (wakeLock && !wakeLock.released))
    return;
  wakePending = true;
  try {
    const lock = await navigator.wakeLock.request('screen');
    if (ended || document.hidden) await lock.release();
    else wakeLock = lock;
  } catch {
  } finally {
    wakePending = false;
  }
}

get('enable-sensors').onclick = async () => {
  if (ended) return;
  try {
    await motion.enable();
    if (motion.permitted) await keepAwake();
  } catch (error) {
    sensorState = 'error';
    message = error.message;
    peer?.send({ type: 'sensor', state: 'error' });
    update();
  }
};
get('calibrate-sensors').onclick = () => {
  if (ended) return;
  release();
  motion.calibrate();
};
get('recalibrate-sensors').onclick = () => {
  if (ended) return;
  release();
  motion.reset();
};
get('disconnect').onclick = () => disconnect(msg.mobile.connectionLost);
sideButtons.forEach((button) => {
  button.onclick = () => {
    release();
    peer?.send({ type: 'select', side: Number(button.dataset.side) });
  };
});
get('mobile-grip').onclick = () => peer?.send({ type: 'grip', side });
get('hold-control').onpointerdown = (event) => {
  if (event.button !== 0 || held || get('hold-control').disabled) return;
  if (performance.now() - motion.lastMotion > STALE_MS) {
    message = msg.mobile.imuInterrupted;
    update();
    return;
  }
  event.preventDefault();
  get('hold-control').setPointerCapture(event.pointerId);
  pointer = event.pointerId;
  held = true;
  const pressedAt = performance.now();
  motion.begin(pressedAt);
  pending = ++requestNumber;
  message = '';
  if (
    !peer?.send({
      type: 'begin',
      request: pending,
      calibration,
      time: pressedAt + clockOffset,
      quaternionWXYZ: [motion.relative.w, motion.relative.x, motion.relative.y, motion.relative.z],
    })
  )
    release(msg.mobile.notReady);
  if (held) watchMotion();
  update();
};
get('hold-control').onpointerup = (event) => {
  if (event.pointerId === pointer) release();
};
get('hold-control').onpointercancel = (event) => {
  if (event.pointerId === pointer) release();
};
get('hold-control').onlostpointercapture = () => {
  if (held) release();
};
get('hold-control').oncontextmenu = (event) => event.preventDefault();
window.addEventListener('blur', () => release());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) motion.reset(msg.mobile.pageHidden);
  else if (motion.permitted) void keepAwake();
});
window.addEventListener('pagehide', () => disconnect(msg.mobile.pageClosed));

if (!room || !token) {
  message = msg.mobile.instructions;
  update();
} else {
  try {
    peer = createPeer({
      role: 'phone',
      room,
      token,
      onOpen() {
        if (ended) return;
        connected = true;
        message = msg.mobile.connectedImu;
        peer.send({ type: 'hello', name: phoneDeviceName() });
        peer.send({ type: 'sensor', state: sensorState, calibration });
        lastClockSync = performance.now();
        peer.send({ type: 'ping', time: lastClockSync });
        update();
      },
      onControl: control,
      onStatus(reason) {
        disconnect(reason);
      },
      onClose(reason) {
        disconnect(reason);
      },
    });
    update();
  } catch (error) {
    disconnect(error.message || msg.mobile.webRtc);
  }
}

if (!ended) motion.start();
