import './mobile.css';
import { Quaternion, Vector3 } from 'three';
import { InertialTracker } from './imu/tracker.js';
import { icon, statusDot, createPeer, POSE_BYTES, STALE_MS, writePose } from './runtime.js';
import { createThemeToggle } from './theme.js';


const screenEvents = screen.orientation || window;
const screenEvent = screen.orientation ? 'change' : 'orientationchange';
const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || navigator.platform === 'iPhone' || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;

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
    this.onScreen = () => this.reset('屏幕方向已改变，请重新校准');
  }
  start() {
    if (this.listening) return;
    if (!window.isSecureContext) { this.onState('error', '请通过 HTTPS 打开手机页面以使用运动传感器'); return; }
    if (!window.DeviceMotionEvent) { this.onState('error', '当前浏览器不支持运动传感器，请更换支持运动传感器的浏览器'); return; }
    window.addEventListener('devicemotion', this.onMotion);
    screenEvents.addEventListener(screenEvent, this.onScreen);
    this.listening = true;
  }
  async enable() {
    this.start();
    if (!this.listening) return;
    const request = window.DeviceMotionEvent.requestPermission;
    if (!this.permitted && request && await request.call(window.DeviceMotionEvent) !== 'granted') throw new Error('未获得运动传感器权限，请在浏览器设置中允许访问');
    if (!this.listening) return;
    this.permitted = true;
    if (!this.calibrated) this.onState('uncalibrated');
    clearTimeout(this.permissionTimer);
    this.permissionTimer = setTimeout(() => {
      if (performance.now() - this.lastMotion >= STALE_MS) {
        this.reset();
        this.onState('error', '尚未收到完整 IMU 数据，请确认系统和浏览器允许访问运动传感器');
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
    if (!this.permitted || !this.lastMotion || performance.now() - this.lastMotion > STALE_MS) { this.onState('uncalibrated', '尚未收到完整 IMU 数据，请稍后重试'); return; }
    this.collecting = true;
    this.onState('calibrating', '保持屏幕朝上、顶部朝前，静止 3 秒…');
    this.calibrationTimer = setTimeout(() => this.reset('未能完成校准，请保持手机静止后重试'), 5000);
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
    const ag = event.accelerationIncludingGravity, gyro = event.rotationRate;
    if (document.hidden || !ag || !gyro || ![ag.x, ag.y, ag.z, gyro.alpha, gyro.beta, gyro.gamma].every(Number.isFinite)) return;
    const now = event.timeStamp, age = performance.now() - now;
    if (now <= this.lastMotion || age > STALE_MS || age < -100) return;
    if ((this.calibrated || this.collecting) && now - this.lastMotion > 120) this.reset('运动数据中断，请重新校准');
    this.lastMotion = now;
    if (this.permissionTimer) { clearTimeout(this.permissionTimer); this.permissionTimer = undefined; }
    if (!this.permitted) { this.permitted = true; this.onState('uncalibrated'); }
    const sign = apple ? -1 : 1;
    const frame = { t: now, ag: [ag.x * sign, ag.y * sign, ag.z * sign], gyro: apple ? [gyro.alpha, gyro.beta, gyro.gamma] : [gyro.beta, gyro.gamma, gyro.alpha] };
    if (this.collecting) {
      if (this.frames.length === 4096) { this.reset('采样数据异常，请重新校准'); return; }
      this.frames.push(frame);
      if (now - this.frames[0].t < 3000) return;
      clearTimeout(this.calibrationTimer);
      try { this.filter = new InertialTracker(this.frames); }
      catch (error) { this.reset(error.message); return; }
      this.frames = [];
      this.orientation.set(this.filter.q[1], this.filter.q[2], this.filter.q[3], this.filter.q[0]);
      this.reference.copy(this.orientation).invert();
      this.collecting = false;
      this.calibrated = true;
      this.onState('ready', '校准完成，可拿起手机并按住操控');
    } else if (this.calibrated) {
      try { this.filter.sample(frame); }
      catch (error) { this.reset(error.message); return; }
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
root.innerHTML = `<header class="mobile-brand"><strong>MetalBrew</strong><span>Playground</span><b>Lite</b></header><section id="session-ended" class="mobile-ended" hidden><h1>${noticeIcon}<span>连接已断开</span></h1><p>如需再次使用，请重新扫描二维码。</p></section><section id="sensor-permission" class="mobile-permission"><h1>${noticeIcon}<span>需要 IMU 访问权限</span></h1><p id="sensor-description">允许访问运动传感器，用于估计手机相对位移和朝向。</p><button type="button" id="enable-sensors">请求访问</button></section><section id="sensor-calibration" class="mobile-calibration"><h1>${noticeIcon}<span>请完成校准</span></h1><ol><li>屏幕朝上平放在桌面上</li><li>手机顶部朝向您的正前方</li></ol><p id="calibration-description" hidden></p><button type="button" id="calibrate-sensors">校准</button></section><div class="mobile-connection" role="status"><span id="connection-dot"></span><strong id="connection-label">正在连接</strong><span id="computer-name"></span><button type="button" id="disconnect">断开</button></div><div class="mobile-side" role="group" aria-label="选择控制的手">${[0, 1].map((side) => `<button type="button" data-side="${side}" aria-pressed="${side === 0}" class="${side === 0 ? 'selected' : ''}">${icon('palm', 32)}<span>${side ? '右手' : '左手'}</span></button>`).join('')}</div><button type="button" id="mobile-grip" class="mobile-grip"></button><button type="button" id="hold-control" class="mobile-hold" aria-pressed="false"><span class="hold-grip hold-grip-left" aria-hidden="true">${icon('drag', 28)}${icon('drag', 28)}${icon('drag', 28)}</span><span class="hold-content">${icon('tap', 78)}<strong id="hold-title">按住</strong><span id="hold-label">使能位姿跟踪</span></span><span class="hold-grip hold-grip-right" aria-hidden="true">${icon('drag', 28)}${icon('drag', 28)}${icon('drag', 28)}</span></button><button type="button" id="recalibrate-sensors" class="mobile-recalibrate" hidden>重新校准</button><p id="mobile-message" class="mobile-message" role="status" aria-live="polite">正在与电脑建立局域网连接…</p>`;

createThemeToggle(root.querySelector('.mobile-brand'));
const elements = Object.fromEntries([...root.querySelectorAll('[id]')].map((element) => [element.id, element]));
const get = (id) => elements[id];
const sideButtons = root.querySelectorAll('[data-side]');
get('connection-dot').innerHTML = statusDot('red');
const connectionDot = get('connection-dot').firstElementChild;
const url = new URL(location.href);
const room = url.searchParams.get('room');
const token = new URLSearchParams(url.hash.slice(1)).get('token');
history.replaceState(null, '', `${url.pathname}${url.search}`);
let peer, connected = false, ready = false, sensorState = 'waiting', side = 0, grippers = true, grips = [false, false];
let held = false, activeEpoch = 0, pending = 0, requestNumber = 0, sequence = 0, pointer = null;
let ended = !room || !token;
let calibration = 0;
let clockOffset = null, lastClockSync = 0, wakeLock, wakePending = false, watchdog;
let sensorDetail = '';
let message = '', computer = room ? room.slice(0, 6) : '';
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
    if (time - lastClockSync >= 30000) { peer.send({ type: 'ping', time }); lastClockSync = time; }
    if (clockOffset !== null) peer.pose(writePose(poseView, calibration, activeEpoch, ++sequence, time + clockOffset, quaternion, position));
  },
});

function update() {
  const enabled = !!activeEpoch;
  connectionDot.classList.toggle('green', connected);
  connectionDot.classList.toggle('red', !connected);
  get('connection-label').textContent = ended ? '已断开' : connected ? '已连接' : '正在连接';
  get('computer-name').textContent = computer;
  get('disconnect').disabled = !connected || ended;
  get('session-ended').hidden = !ended;
  get('session-ended').querySelector('p').textContent = message || '如需再次使用，请重新扫描二维码。';
  const authorized = motion.permitted;
  get('sensor-permission').hidden = ended || authorized && sensorState !== 'error';
  get('enable-sensors').disabled = ended;
  get('sensor-description').textContent = sensorState === 'error' ? message : '允许访问运动传感器，用于估计手机相对位移和朝向。';
  get('enable-sensors').textContent = sensorState === 'error' ? '重新请求访问' : '请求访问';
  get('sensor-calibration').hidden = ended || sensorState === 'ready';
  get('calibrate-sensors').disabled = ended || !authorized || sensorState === 'calibrating';
  get('calibrate-sensors').textContent = sensorState === 'calibrating' ? '正在校准…' : '校准';
  get('calibration-description').textContent = sensorDetail;
  get('calibration-description').hidden = !sensorDetail;
  get('recalibrate-sensors').hidden = ended || sensorState !== 'ready';
  get('recalibrate-sensors').disabled = ended;
  sideButtons.forEach((button) => {
    const selected = Number(button.dataset.side) === side;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', String(selected));
    button.disabled = ended || !connected;
  });
  const grip = get('mobile-grip');
  grip.disabled = ended || !connected || !ready;
  grip.classList.toggle('closed', grips[side]);
  grip.setAttribute('aria-pressed', String(grips[side]));
  const label = `${grips[side] ? '释放' : '闭合'} <span>${side ? '右' : '左'}${grippers ? '侧夹爪' : '手'}</span>`;
  if (grip.innerHTML !== label) grip.innerHTML = label;
  get('hold-control').disabled = ended || !connected || !ready || sensorState !== 'ready' || clockOffset === null;
  get('hold-control').classList.toggle('tracking', enabled);
  get('hold-control').setAttribute('aria-pressed', String(enabled));
  get('hold-title').textContent = enabled ? '' : held ? '准备中' : '按住';
  get('hold-label').textContent = enabled ? '正在跟踪位姿' : held ? '正在建立相对参考' : '使能位姿跟踪';
  get('mobile-message').textContent = ended ? '' : message || (enabled ? '松开保持当前位姿，再次按住重新起算位移。' : ready ? '按住后移动或转动手机，松开保持当前位姿。' : '等待电脑场景准备完成。');
}

function watchMotion() {
  const remaining = STALE_MS - (performance.now() - motion.lastMotion);
  if (remaining <= 0) release('传感器数据中断，请重新按住操控');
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
  if (pointer !== null && get('hold-control').hasPointerCapture(pointer)) get('hold-control').releasePointerCapture(pointer);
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
    if (!motion.calibrated || performance.now() - motion.lastMotion > STALE_MS) { release('暂无有效 IMU 数据，请重新按住'); return; }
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
  } else if (value.type === 'bye') disconnect('电脑已结束遥操，请重新扫码');
}

function disconnect(reason) {
  ended = true;
  release();
  peer?.send({ type: 'bye' });
  peer?.close(); peer = null;
  connected = ready = false;
  motion.dispose();
  sensorState = 'waiting';
  message = reason;
  void wakeLock?.release().catch(() => {});
  update();
}

async function keepAwake() {
  if (ended || document.hidden || !navigator.wakeLock || wakePending || wakeLock && !wakeLock.released) return;
  wakePending = true;
  try {
    const lock = await navigator.wakeLock.request('screen');
    if (ended || document.hidden) await lock.release();
    else wakeLock = lock;
  } catch {}
  finally { wakePending = false; }
}

get('enable-sensors').onclick = async () => {
  if (ended) return;
  try {
    await motion.enable();
    if (motion.permitted) await keepAwake();
  } catch (error) { sensorState = 'error'; message = error.message; peer?.send({ type: 'sensor', state: 'error' }); update(); }
};
get('calibrate-sensors').onclick = () => { if (ended) return; release(); motion.calibrate(); };
get('recalibrate-sensors').onclick = () => { if (ended) return; release(); motion.reset(); };
get('disconnect').onclick = () => disconnect('已断开，请在电脑刷新二维码后重新扫码');
sideButtons.forEach((button) => { button.onclick = () => { release(); peer?.send({ type: 'select', side: Number(button.dataset.side) }); }; });
get('mobile-grip').onclick = () => peer?.send({ type: 'grip', side });
get('hold-control').onpointerdown = (event) => {
  if (event.button !== 0 || held || get('hold-control').disabled) return;
  if (performance.now() - motion.lastMotion > STALE_MS) { message = 'IMU 数据中断，请确认传感器权限'; update(); return; }
  event.preventDefault();
  get('hold-control').setPointerCapture(event.pointerId);
  pointer = event.pointerId;
  held = true;
  const pressedAt = performance.now();
  motion.begin(pressedAt);
  pending = ++requestNumber;
  message = '';
  if (!peer?.send({ type: 'begin', request: pending, calibration, time: pressedAt + clockOffset, quaternionWXYZ: [motion.relative.w, motion.relative.x, motion.relative.y, motion.relative.z] })) release('连接未就绪，请重新配对');
  if (held) watchMotion();
  update();
};
get('hold-control').onpointerup = (event) => { if (event.pointerId === pointer) release(); };
get('hold-control').onpointercancel = (event) => { if (event.pointerId === pointer) release(); };
get('hold-control').onlostpointercapture = () => { if (held) release(); };
get('hold-control').oncontextmenu = (event) => event.preventDefault();
window.addEventListener('blur', () => release());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) motion.reset('页面已隐藏，请重新校准');
  else if (motion.permitted) void keepAwake();
});
window.addEventListener('pagehide', () => disconnect('页面已离开'));


if (!room || !token) {
  message = '请在电脑 Playground 中选择“使用手机”，扫描二维码打开此页面。';
  update();
} else {
  try {
    peer = createPeer({
      role: 'phone', room, token,
      onOpen() {
        if (ended) return;
        connected = true;
        message = '已连接电脑，请完成 IMU 校准。';
        const name = /iPhone/.test(navigator.userAgent) ? 'iPhone' : /iPad/.test(navigator.userAgent) ? 'iPad' : /Android/.test(navigator.userAgent) ? 'Android 手机' : '手机';
        peer.send({ type: 'hello', name });
        peer.send({ type: 'sensor', state: sensorState, calibration });
        lastClockSync = performance.now();
        peer.send({ type: 'ping', time: lastClockSync });
        update();
      },
      onControl: control,
      onStatus(reason) { disconnect(reason); },
      onClose(reason) { disconnect(reason); },
    });
    update();
  } catch (error) { disconnect(error.message || '当前浏览器无法建立 WebRTC 连接，请更换支持 WebRTC 的浏览器'); }
}

if (!ended) motion.start();
