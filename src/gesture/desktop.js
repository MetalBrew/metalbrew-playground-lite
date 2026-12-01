import { Quaternion, Vector3 } from 'three';
import { createPeer, icon, POSE_BYTES, readPose, STALE_MS, statusDot } from '../runtime.js';
import { createPhonePairing } from '../phone-pairing.js';
import { stopStream, openGestureCamera } from './camera.js';
import { createGestureGuide } from './guide.js';
import { gestureIcon, gestureRefreshIcon } from './graphics.js';
import { cameraPreview, bindCameraPreview } from './camera-preview.js';
import { handPreviewBytes, readHandPreview } from './hand-preview-packet.js';
import { createGestureTarget } from './target.js';
import { createGestureVision } from './vision.js';
import { cameraFeedback, bindCameraFeedback } from './status.js';
import './style.css';

const reveal = (name, contents = '') => `<div class="gesture-reveal ${name}"><div><div>${contents}</div></div></div>`;
const cameraPanel = (label, retry = false) => cameraPreview({ label, retry, overlay: true }) + cameraFeedback;
const phonePanel = () => reveal('gesture-phone-pairing', `
  <p>将同一局域网下的手机作为相机。</p>
  <div class="phone-qr"><span></span><img alt="扫描二维码连接手机相机"></div>
  <p class="phone-pairing-detail" role="status"></p>
  <button type="button" class="pill-button" data-gesture-refresh>${gestureRefreshIcon(20)}刷新</button>`)
  + reveal('gesture-phone-connected', `
  <div class="phone-connection">${statusDot('green')}<strong>已连接</strong><span data-gesture-phone-name></span></div>
  ${cameraPreview({ label: '手机相机已就绪', remote: true })}${cameraFeedback}`);
const cameraLayout = () => `<div class="gesture-io" data-phone="false"><div class="gesture-phone-module">
  <div class="gesture-phone-header">
    <span class="gesture-phone-title" aria-hidden="true">${icon('phone', 32)}使用手机相机</span>
    <button type="button" data-gesture-phone aria-label="使用手机相机" aria-controls="gesture-phone-config" aria-expanded="false">${icon('arrow', 24)}</button>
    <button type="button" data-gesture-phone-close aria-label="关闭手机相机配置" inert>${icon('close', 21)}</button>
  </div>
  ${reveal('gesture-phone-config', phonePanel())}</div>
  ${reveal('gesture-camera-zone', cameraPanel('电脑摄像头画面', true))}</div>`;

function setVisible(element, value) {
  element.dataset.visible = String(value);
  element.inert = !value;
}

export function createGestureDesktop(actions) {
  const target = createGestureTarget(actions);
  const guide = createGestureGuide();
  const remoteInput = { pose: { position: new Vector3(), quaternion: new Quaternion() }, anchor: null };
  let panel, layout, phoneButton, phoneClose, config, local, phone;
  let run, phoneMode = false, request, peer, expiry, connection, hasShownGuide = false, remoteTimer, remoteHandTimer;
  let paused = false;

  function clearRun() {
    const current = run;
    run = null;
    if (!current) return;
    current.vision?.stop();
    current.preview.video.srcObject = null;
    current.preview.clear();
    current.preview.active(false);
    stopStream(current.local);
    current.feedback.fov(null);
  }

  function showTracking(current, active, points, width, height) {
    if (points !== undefined) current.preview.drawHand(points, width, height);
    if (active !== current.active) {
      current.active = active;
      current.preview.active(active);
    }
  }

  function failRun(current, error) {
    if (run !== current) return;
    clearRun();
    current.preview.state('missing', current.local ? '相机画面不可用' : undefined);
    current.feedback.error(error);
  }

  function vision(current, stream) {
    if (current !== run) return;
    const { preview } = current;
    preview.video.srcObject = stream;
    const complete = (step) => { if (current === run) preview.complete(step); };
    current.vision = createGestureVision({
      video: preview.video,
      onCameraReady() { complete('environment'); },
      onModelReady() { complete('model'); },
      onFov(value) { if (current === run) current.feedback.fov(value); },
      onFrame() { complete('ready'); },
      onPreviewFrame: preview.showFrame,
      onPose(control, changed, landmarks, _observedAt, width, height) {
        if (current !== run) return;
        if (changed && !paused) target.update(control, current.mirrored);
        const active = !paused && Boolean(control.pinched && control.pose) && actions.canMove();
        const points = landmarks ?? (control.pose ? undefined : null);
        showTracking(current, active, points, width, height);
      },
      onError(reason) { failRun(current, reason); },
    });
  }

  function prepare(view, mirrored) {
    const current = { ...view, mirrored, active: false };
    run = current;
    current.feedback.error('');
    current.preview.mirror(mirrored);
    current.preview.state('loading');
    return current;
  }

  async function startLocal() {
    if (!panel || phoneMode || run) return;
    const current = prepare(local, true);
    try {
      current.local = await openGestureCamera('user');
      if (current !== run) { stopStream(current.local); return; }
      current.local.getVideoTracks()[0].onended = () => failRun(current, '摄像头已停止供帧，请重试');
      vision(current, current.local);
    } catch { failRun(current, ''); }
  }

  function renderPhone() {
    const { phase, detail, qr, name } = connection;
    const connected = phase === 'connected';
    setVisible(phone.pairing, !connected);
    setVisible(phone.node, connected);
    if (connected) phone.node.querySelector('[data-gesture-phone-name]').textContent = name || '手机';
    else {
      const place = phone.pairing.querySelector('.phone-qr');
      const image = place.querySelector('img');
      const ready = Boolean(qr);
      const marker = phase === 'error' ? 'caution' : 'loading';
      if (ready && image.getAttribute('src') !== qr) image.src = qr;
      if (place.dataset.icon !== marker) {
        place.dataset.icon = marker;
        place.querySelector(':scope > span').innerHTML = icon(marker, 34);
      }
      place.dataset.ready = String(ready);
      phone.pairing.querySelector('.phone-pairing-detail').textContent = detail;
    }
  }

  function closePairing() {
    request?.abort();
    request = null;
    clearTimeout(expiry);
    const previous = peer;
    peer = null;
    previous?.send({ type: 'bye' });
    previous?.close();
    stopRemote();
    clearRemoteHand();
    connection = null;
    clearRun();
  }

  function stopRemote() {
    clearTimeout(remoteTimer);
    remoteInput.anchor = null;
    remoteInput.epoch = 0;
    phone?.preview.active(false);
  }

  function clearRemoteHand() {
    clearTimeout(remoteHandTimer);
    phone?.preview.drawHand(null);
  }

  function receiveFrame(buffer) {
    if (connection.camera !== 'ready' || !(buffer instanceof ArrayBuffer)) return;
    if (buffer.byteLength === POSE_BYTES) { receivePose(buffer); return; }
    if (buffer.byteLength === POSE_BYTES + handPreviewBytes) receivePose(buffer.slice(0, POSE_BYTES));
    const hand = readHandPreview(buffer);
    if (!hand || hand.camera !== connection.sequence || hand.sequence <= connection.lastHand) return;
    const age = performance.now() - hand.time;
    if (age > STALE_MS || age < -100) return;
    connection.lastHand = hand.sequence;
    phone.preview.drawHand(hand.points, hand.width, hand.height);
    clearTimeout(remoteHandTimer);
    remoteHandTimer = setTimeout(clearRemoteHand, STALE_MS);
  }

  function receivePose(buffer) {
    if (paused || !actions.canMove()) return;
    const value = remoteInput.pose;
    if (!readPose(buffer, value) || value.calibration !== connection.sequence || value.epoch <= connection.released
      || value.sequence <= connection.lastPose) return;
    const age = performance.now() - value.time;
    if (age > STALE_MS || age < -100) return;
    connection.lastPose = value.sequence;
    if (value.epoch !== remoteInput.epoch) {
      remoteInput.anchor = null;
      remoteInput.epoch = value.epoch;
      phone.preview.active(true);
    }
    target.update(remoteInput, connection.mirrored);
    clearTimeout(remoteTimer);
    remoteTimer = setTimeout(stopRemote, STALE_MS);
  }

  function phoneControl(message) {
    if (message.type === 'hello' && typeof message.name === 'string') {
      connection.name = message.name.slice(0, 48);
      renderPhone();
    } else if (message.type === 'ping' && Number.isFinite(message.time)) {
      peer.send({ type: 'pong', time: message.time, desktop: performance.now(), handPreview: true });
    } else if (message.type === 'camera' && message.state === 'loading'
      && Number.isSafeInteger(message.sequence) && message.sequence > connection.sequence) {
      stopRemote();
      clearRemoteHand();
      connection.sequence = message.sequence;
      connection.camera = 'loading';
      connection.mirrored = message.mirrored === true;
      phone.preview.mirror(connection.mirrored);
      phone.feedback.error('');
      phone.feedback.fov(null);
      phone.preview.state('loading', '正在准备手机相机');
    } else if (message.sequence === connection.sequence) {
      if (message.type === 'camera' && message.state === 'failed') {
        stopRemote();
        clearRemoteHand();
        connection.camera = 'failed';
        phone.preview.state('missing', message.opened === true ? '相机画面不可用' : undefined);
        phone.feedback.fov(null);
        phone.feedback.error(typeof message.reason === 'string' ? message.reason.slice(0, 160) : '');
      } else if (message.type === 'camera-step' && connection.camera === 'loading') {
        if (phone.preview.complete(message.step) && message.step === 'ready') connection.camera = 'ready';
      } else if (message.type === 'camera-fov' && ['sampling', 'pending', 'done', 'failed'].includes(message.state)
        && Number.isFinite(message.degrees) && message.degrees > 0 && message.degrees < 180) {
        phone.feedback.fov(message);
      } else if (message.type === 'release' && Number.isSafeInteger(message.epoch)) {
        connection.released = Math.max(connection.released, message.epoch);
        if (remoteInput.epoch <= connection.released) stopRemote();
      }
    }
  }

  async function pair() {
    closePairing();
    const controller = new AbortController();
    request = controller;
    const matching = () => request === controller && phoneMode;
    connection = { phase: 'pairing', detail: '正在准备二维码…', qr: '', sequence: 0, lastPose: 0, lastHand: 0, released: 0 };
    renderPhone();
    function failed(reason) {
      if (!matching()) return;
      closePairing();
      connection = { phase: 'error', detail: reason, qr: '' };
      renderPhone();
    }
    try {
      const { room, qr } = await createPhonePairing(controller.signal, 'camera');
      if (!matching()) return;
      connection.qr = qr;
      connection.detail = '将手机与当前电脑接入同一个局域网，扫描二维码进入遥操页面并完成配对。';
      renderPhone();
      peer = createPeer({
        role: 'desktop', room: room.id, token: room.ownerToken,
        onOpen() {
          if (!matching()) return;
          clearTimeout(expiry);
          connection.phase = 'connected';
          phone.feedback.error('');
          phone.preview.state('loading', '等待手机相机');
          renderPhone();
        },
        onPose(buffer) { if (matching()) receiveFrame(buffer); },
        onControl(message) { if (matching()) phoneControl(message); },
        onStatus(reason) {
          if (!matching()) return;
          if (connection.phase === 'connected') failed(reason);
          else { connection.detail = reason; renderPhone(); }
        },
        onClose: failed,
      });
      expiry = setTimeout(() => failed('二维码已过期，请刷新后重新扫码'), Math.max(0, room.expiresAt - Date.now()));
    } catch (error) { failed(error.message || '无法连接手机配对服务'); }
  }

  function setPhone(value) {
    if (phoneMode === value) return;
    phoneMode = value;
    layout.dataset.phone = String(value);
    phoneButton.setAttribute('aria-expanded', String(value));
    phoneButton.inert = value;
    phoneClose.inert = !value;
    (value ? phoneClose : phoneButton).focus({ preventScroll: true });
    setVisible(config, value);
    setVisible(local.node, !value);
    if (value) void pair();
    else { closePairing(); void startLocal(); }
  }

  function render(container, helpers) {
    if (panel !== container || !container.querySelector('.gesture-io')) {
      local?.preview.dispose();
      phone?.preview.dispose();
      panel = container;
      actions.setActive(true);
      helpers.animatePanel(panel, `${helpers.back()}<div class="gesture-heading">${gestureIcon(46)}<h1>使用手势遥操</h1><button type="button" class="gesture-guide-trigger">${icon('tips', 17)}引导</button></div>
        ${reveal('gesture-guide-slot')}${cameraLayout()}<div class="gesture-keys">${helpers.keys()}</div>${helpers.wristCameras}`);
      layout = panel.querySelector('.gesture-io');
      config = layout.querySelector('.gesture-phone-config');
      config.id = 'gesture-phone-config';
      phoneButton = layout.querySelector('[data-gesture-phone]');
      phoneClose = layout.querySelector('[data-gesture-phone-close]');
      const bindView = (node) => ({ node, preview: bindCameraPreview(node.querySelector('.gesture-preview')), feedback: bindCameraFeedback(node.querySelector('.gesture-status')) });
      local = bindView(layout.querySelector('.gesture-camera-zone'));
      phone = bindView(config.querySelector('.gesture-phone-connected'));
      phone.pairing = config.querySelector('.gesture-phone-pairing');
      setVisible(config, false);
      setVisible(phone.node, false);
      setVisible(phone.pairing, false);
      setVisible(local.node, true);
      guide.mount(panel.querySelector('.gesture-guide-slot'), panel.querySelector('.gesture-guide-trigger'));
      if (!hasShownGuide) { guide.open(false); hasShownGuide = true; }
      layout.onclick = ({ target }) => {
        if (target.closest('[data-gesture-phone]')) setPhone(true);
        if (target.closest('[data-gesture-phone-close]')) setPhone(false);
        if (target.closest('[data-gesture-refresh]')) void pair();
        if (target.closest('[data-gesture-start]')) void startLocal();
        if (target.closest('[data-gesture-calibrate]')) {
          if (phoneMode) peer?.send({ type: 'recalibrate', sequence: connection.sequence });
          else run?.vision?.calibrate();
        }
      };
      void startLocal();
    }
    helpers.updateKeys(target.side);
  }

  function stop() {
    closePairing();
    local?.preview.dispose();
    phone?.preview.dispose();
    phoneMode = false;
    paused = false;
    if (panel) {
      actions.setActive(false);
      layout.remove();
      guide.dispose();
    }
    panel = null;
    layout = phoneButton = phoneClose = config = local = phone = null;
  }

  function hold() {
    run?.vision?.hold();
    remoteInput.anchor = null;
  }

  return {
    render, stop,
    side(value) { if (target.side !== value) { target.setSide(value); hold(); } },
    get activeSide() { return target.side; },
    hold,
    setPaused(value) {
      if (paused === Boolean(value)) return;
      paused = Boolean(value);
      hold();
      if (paused) {
        if (run) showTracking(run, false);
        stopRemote();
      }
    },
  };
}
