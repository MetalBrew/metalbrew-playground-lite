import { msg } from '../locales/index.js';
import { Quaternion, Vector3 } from 'three';
import { createPeer } from '../phone/peer.js';
import { icon, statusDot } from '../ui/lite-icons.js';
import { POSE_BYTES, readPose, STALE_MS } from '../phone/pose.js';
import { createPhonePairing } from '../phone/pairing.js';
import { pairingView, updatePairingView } from '../phone/pairing-view.js';
import { cameraError, stopStream } from './camera.js';
import { openCamera } from '../vision/camera-access.js';
import { createGestureGuide } from './guide.js';
import { cameraPreview, bindCameraPreview } from './camera-preview.js';
import { handPreviewBytes, readHandPreview } from './hand-preview-packet.js';
import { createGestureTarget } from './target.js';
import { teleopScale } from '../teleop/controls.js';
import { createGestureVision } from './vision.js';
import { cameraFeedback, bindCameraFeedback } from './status.js';
import './style.css';

const reveal = (name, contents = '') =>
  `<div class="gesture-reveal ${name}"><div><div>${contents}</div></div></div>`;
const cameraPanel = (label, retry = false) => cameraPreview({ label, retry, overlay: true }) + cameraFeedback;
const phonePanel = () =>
  reveal('gesture-phone-pairing', pairingView(msg.camera.pairingCode)) +
  reveal(
    'gesture-phone-connected',
    `
  <div class="phone-connection">${statusDot('green')}<strong>${msg.common.connected}</strong><span data-gesture-phone-name></span></div>
  ${cameraPreview({ label: msg.camera.phoneReady, remote: true })}${cameraFeedback}`,
  );
const cameraLayout = () => `<div class="gesture-io" data-phone="false"><div class="gesture-phone-module">
  <div class="gesture-phone-header">
    <span class="gesture-phone-title" aria-hidden="true">${msg.camera.usePhoneWithIcon(icon('phone', 32))}</span>
    <button type="button" data-gesture-phone aria-label="${msg.camera.usePhone}" aria-controls="gesture-phone-config" aria-expanded="false">${icon('arrow', 24)}</button>
    <button type="button" data-gesture-phone-close aria-label="${msg.camera.closeSetup}" inert>${icon('close', 21)}</button>
  </div>
  ${reveal('gesture-phone-config', phonePanel())}</div>
  ${reveal('gesture-camera-zone', cameraPanel(msg.camera.desktopFeed, true))}</div>`;

function setVisible(element, value) {
  element.dataset.visible = String(value);
  element.inert = !value;
}

export function createGestureDesktop(actions) {
  const target = createGestureTarget(actions);
  const guide = createGestureGuide();
  const remoteInput = { pose: { position: new Vector3(), quaternion: new Quaternion() }, anchor: null };
  let panel, layout, phoneButton, phoneClose, config, local, phone;
  let run,
    phoneMode = false,
    request,
    peer,
    expiry,
    connection,
    hasShownGuide = false,
    remoteTimer,
    remoteHandTimer;
  let paused = false,
    scale = 1;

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
    current.preview.state('missing', current.local ? msg.camera.noFeed : undefined);
    current.feedback.error(error);
  }

  function vision(current, stream) {
    if (current !== run) return;
    const { preview } = current;
    preview.video.srcObject = stream;
    const complete = (step) => {
      if (current === run) preview.complete(step);
    };
    current.vision = createGestureVision({
      video: preview.video,
      onCameraReady() {
        complete('environment');
      },
      onModelReady() {
        complete('model');
      },
      onModelError(error) {
        if (current !== run) return;
        current.feedback.error(error);
        preview.state('live');
      },
      onFov(value) {
        if (current === run) current.feedback.fov(value);
      },
      onFrame() {
        complete('ready');
      },
      onPreviewFrame: preview.showFrame,
      onPose(control, changed, landmarks, _observedAt, width, height) {
        if (current !== run) return;
        if (changed && !paused) target.update(control, current.mirrored, scale);
        const active = !paused && Boolean(control.pinched && control.pose) && actions.canMove();
        const points = landmarks ?? (control.pose ? undefined : null);
        showTracking(current, active, points, width, height);
      },
      onError(reason) {
        failRun(current, reason);
      },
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
      current.local = await openCamera({ facingMode: 'user' });
      if (current !== run) {
        stopStream(current.local);
        return;
      }
      current.local.getVideoTracks()[0].onended = () => failRun(current, msg.camera.noFrames);
      vision(current, current.local);
    } catch (error) {
      failRun(current, cameraError(error));
    }
  }

  function renderPhone() {
    const { phase, name } = connection;
    const connected = phase === 'connected';
    setVisible(phone.pairing, !connected);
    setVisible(phone.node, connected);
    if (connected)
      phone.node.querySelector('[data-gesture-phone-name]').textContent = name || msg.camera.phone;
    else updatePairingView(phone.pairing, connection);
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
    if (buffer.byteLength === POSE_BYTES) {
      receivePose(buffer);
      return;
    }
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
    if (
      !readPose(buffer, value) ||
      value.calibration !== connection.sequence ||
      value.epoch <= connection.released ||
      value.sequence <= connection.lastPose
    )
      return;
    const age = performance.now() - value.time;
    if (age > STALE_MS || age < -100) return;
    connection.lastPose = value.sequence;
    if (value.epoch !== remoteInput.epoch) {
      remoteInput.anchor = null;
      remoteInput.epoch = value.epoch;
      phone.preview.active(true);
    }
    target.update(remoteInput, connection.mirrored, scale);
    clearTimeout(remoteTimer);
    remoteTimer = setTimeout(stopRemote, STALE_MS);
  }

  function phoneControl(message) {
    if (message.type === 'hello' && typeof message.name === 'string') {
      connection.name = message.name.slice(0, 48);
      renderPhone();
    } else if (message.type === 'ping' && Number.isFinite(message.time)) {
      peer.send({ type: 'pong', time: message.time, desktop: performance.now(), handPreview: true });
    } else if (
      message.type === 'camera' &&
      message.state === 'loading' &&
      Number.isSafeInteger(message.sequence) &&
      message.sequence > connection.sequence
    ) {
      stopRemote();
      clearRemoteHand();
      connection.sequence = message.sequence;
      connection.camera = 'loading';
      connection.mirrored = message.mirrored === true;
      phone.preview.mirror(connection.mirrored);
      phone.feedback.error('');
      phone.feedback.fov(null);
      phone.preview.state('loading', msg.camera.preparingPhone);
    } else if (message.sequence === connection.sequence) {
      if (message.type === 'camera' && message.state === 'failed') {
        stopRemote();
        clearRemoteHand();
        connection.camera = 'failed';
        phone.preview.state('missing', message.opened === true ? msg.camera.noFeed : undefined);
        phone.feedback.fov(null);
        phone.feedback.error(typeof message.reason === 'string' ? message.reason.slice(0, 160) : '');
      } else if (message.type === 'camera-step' && connection.camera === 'loading') {
        if (phone.preview.complete(message.step) && message.step === 'ready') connection.camera = 'ready';
      } else if (
        message.type === 'camera-fov' &&
        ['sampling', 'pending', 'done', 'failed'].includes(message.state) &&
        Number.isFinite(message.degrees) &&
        message.degrees > 0 &&
        message.degrees < 180
      ) {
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
    connection = { phase: 'pairing', detail: '', qr: '', sequence: 0, lastPose: 0, lastHand: 0, released: 0 };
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
      renderPhone();
      peer = createPeer({
        role: 'desktop',
        room: room.id,
        token: room.ownerToken,
        onOpen() {
          if (!matching()) return;
          clearTimeout(expiry);
          connection.phase = 'connected';
          phone.feedback.error('');
          phone.preview.state('loading', msg.camera.waitingPhone);
          renderPhone();
        },
        onPose(buffer) {
          if (matching()) receiveFrame(buffer);
        },
        onControl(message) {
          if (matching()) phoneControl(message);
        },
        onStatus(reason) {
          if (!matching()) return;
          if (connection.phase === 'connected') failed(reason);
          else {
            connection.detail = reason;
            renderPhone();
          }
        },
        onClose: failed,
      });
      expiry = setTimeout(() => failed(msg.camera.expired), Math.max(0, room.expiresAt - Date.now()));
    } catch (error) {
      failed(error.message || msg.camera.serviceFailed);
    }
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
    else {
      closePairing();
      void startLocal();
    }
  }

  function render(container, helpers) {
    if (panel !== container || !container.querySelector('.gesture-io')) {
      local?.preview.dispose();
      phone?.preview.dispose();
      panel = container;
      actions.setActive(true);
      helpers.animatePanel(
        panel,
        `<div class="gesture-heading"><button type="button" class="gesture-guide-trigger">${msg.camera.guideWithIcon(icon('tips', 17))}</button></div>
        ${reveal('gesture-guide-slot')}${cameraLayout()}<div class="gesture-keys">${helpers.keys()}</div>${helpers.scaleSlider()}`,
        () => {
          panel.classList.add('gesture-mounting');
          layout = panel.querySelector('.gesture-io');
          config = layout.querySelector('.gesture-phone-config');
          config.id = 'gesture-phone-config';
          phoneButton = layout.querySelector('[data-gesture-phone]');
          phoneClose = layout.querySelector('[data-gesture-phone-close]');
          const bindView = (node) => ({
            node,
            preview: bindCameraPreview(node.querySelector('.gesture-preview')),
            feedback: bindCameraFeedback(node.querySelector('.gesture-status')),
          });
          local = bindView(layout.querySelector('.gesture-camera-zone'));
          phone = bindView(config.querySelector('.gesture-phone-connected'));
          phone.pairing = config.querySelector('.gesture-phone-pairing');
          setVisible(config, false);
          setVisible(phone.node, false);
          setVisible(phone.pairing, false);
          setVisible(local.node, true);
          guide.mount(
            panel.querySelector('.gesture-guide-slot'),
            panel.querySelector('.gesture-guide-trigger'),
          );
          if (!hasShownGuide) {
            guide.open(false);
            hasShownGuide = true;
          }
          panel.getBoundingClientRect();
          panel.classList.remove('gesture-mounting');
          layout.onclick = ({ target }) => {
            if (target.closest('[data-gesture-phone]')) setPhone(true);
            if (target.closest('[data-gesture-phone-close]')) setPhone(false);
            if (target.closest('[data-phone-refresh]')) void pair();
            if (target.closest('[data-gesture-start]')) void startLocal();
            if (target.closest('[data-gesture-calibrate]')) {
              if (phoneMode) peer?.send({ type: 'recalibrate', sequence: connection.sequence });
              else run?.vision?.calibrate();
            }
          };
        },
      );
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
    render,
    stop,
    side(value) {
      if (target.side !== value) {
        target.setSide(value);
        hold();
      }
    },
    get activeSide() {
      return target.side;
    },
    get scale() {
      return scale;
    },
    setScale(value) {
      const next = teleopScale(value);
      if (next !== scale) {
        scale = next;
        hold();
      }
      return scale;
    },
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
