import { setPressed } from '../ui/choice-state.js';
import { motion as transition } from '../ui/lite-motion.js';
import { locale, msg, updateLabels } from '../locales/index.js';
import './style.css';
import { robotModels } from '../workspace/layout.js';
import Plus from '@icon-park/svg/es/icons/Plus';
import Camera from '@icon-park/svg/es/icons/Camera';
import Laptop from '@icon-park/svg/es/icons/Laptop';
import { cameraInputs, openCamera } from './browser-camera.js';
import { cameraError, stopStream } from '../gesture/camera.js';
import Share from '@icon-park/svg/es/icons/Share';
import Down from '@icon-park/svg/es/icons/Down';
import Connect from '@icon-park/svg/es/icons/Connect';
import { renderGlyph as glyph } from '../ui/lite-icons.js';
import { mobileWorkspace } from '../ui/mobile-layout.js';
import { disconnectButton, setDisconnectAction } from '../ui/disconnect.js';
import { pairingQR } from '../phone/pairing.js';
import { cameraInfo } from '../ui/camera-info.js';
import { addLocalCamera, hasLocalCamera, cameraEvents, cameraSession, realCameras } from './camera-nodes.js';
import { element } from '../ui/controls.js';
import { openRobot } from './connection.js';

export function takePairing() {
  const url = new URL(location.href);
  const code = url.searchParams.get('pair')?.toUpperCase();
  const pairing = /^[A-Z0-9]{4}$/.test(code || '')
    ? { code, address: url.searchParams.get('address') }
    : null;
  if (pairing) {
    url.searchParams.delete('pair');
    url.searchParams.delete('address');
    history.replaceState(history.state, '', url);
  }
  return pairing;
}

const sdk = { devices: new Map() };

function openDevice(pool, motion) {
  const item = {
    connectionId: {},
    async acquire(op, args) {
      if (item.info.controlAllowed === false) throw Error(msg.robot.wifi);
      if (item.lease || item.acquiring || item.stopping) throw Error(msg.robot.active);
      const attempt = (item.acquiring = Symbol());
      pool.listener?.refresh();
      try {
        if (item.releasing) await item.releasing;
        if (attempt !== item.acquiring) throw Error(msg.robot.ended);
        const result = await item.connection.request(op, args);
        if (attempt !== item.acquiring) throw Error(msg.robot.ended);
        if (!result?.lease) throw Error('Missing REAL lease');
        item.running = true;
        item.lease = result.lease;
        return result;
      } finally {
        if (item.acquiring === attempt) item.acquiring = null;
        pool.listener?.refresh();
      }
    },
    release(lease) {
      if (!lease || item.lease !== lease) return;
      item.lease = null;
      item.releasing = item.connection
        .request('release', { lease })
        .catch((reason) => item.connection.close(reason))
        .finally(() => {
          item.releasing = null;
        });
    },
    standby() {
      item.acquiring = item.lease = null;
      item.running = false;
      pool.listener?.refresh();
    },
  };
  item.connection = openRobot({
    motion,
    onState(value) {
      item.state = value;
      pool.listener?.state?.(value, item);
    },
    onControl(event) {
      if (event.lease && item.lease !== event.lease) return;
      if (event.event === 'standby') item.standby();
      pool.listener?.control?.(event, item);
    },
    onClose(reason) {
      item.standby();
      const paired = pool.devices.delete(item.connection);
      if (pool.selected === item) pool.selected = pool.devices.values().next().value;
      pool.listener?.closed(item, reason, paired);
      pool.onDisconnect?.();
    },
  });
  return item;
}

window.addEventListener('pagehide', (event) => {
  if (event.persisted) return;
  sdk.listener = null;
  for (const { connection } of sdk.devices.values()) connection.close();
});

function cameraSection(className, icon, title, expand) {
  const card = element('section', 'camera-pair-link ' + className);
  const toggle = element('button', '');
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.innerHTML = '<span>' + glyph(icon, 19) + '</span><strong>' + title + '</strong>' + glyph(Down, 16);
  const section = element('div', 'sim2real-section');
  section.inert = true;
  const body = element('div', '');
  section.append(body);
  card.append(toggle, section);
  toggle.onclick = () => {
    section.inert = !section.inert;
    toggle.setAttribute('aria-expanded', String(!section.inert));
    if (section.inert) return;
    for (const other of card.parentElement.querySelectorAll(
      '.camera-pair-link > button[aria-expanded="true"]',
    ))
      if (other !== toggle) other.click();
    expand(body);
  };
  return card;
}

function localCameras(signal, activate) {
  const zh = locale === 'zh';
  const title = zh ? '添加本机摄像机' : 'Add local camera';
  const card = cameraSection('camera-local', Laptop, title, () => refresh());
  const body = card.querySelector('.sim2real-section > div');
  const rows = element('div', 'local-lenses');
  const hint = element('small', '');
  hint.role = 'status';
  body.append(rows, hint);
  let busy = false;
  function action(label, run) {
    const button = element('button', '', label);
    button.type = 'button';
    button.onclick = async () => {
      if (busy) return;
      busy = rows.inert = true;
      hint.textContent = msg.camera.opening;
      let temporary;
      try {
        temporary = await run();
        await refresh();
      } catch (error) {
        hint.textContent = cameraError(error);
      } finally {
        stopStream(temporary);
        busy = rows.inert = false;
      }
    };
    rows.append(button);
    return button;
  }
  async function refresh() {
    if (signal.aborted || card.querySelector('.sim2real-section').inert) return;
    try {
      const inputs = await cameraInputs();
      rows.replaceChildren();
      hint.textContent = '';
      if (!inputs.some((device) => device.deviceId && device.label)) {
        action(zh ? '允许访问摄像头' : 'Allow camera access', () => openCamera());
        return;
      }
      for (const { deviceId, label } of inputs) {
        if (!deviceId) continue;
        const added = hasLocalCamera(deviceId);
        const button = action(label || title, async () => {
          await addLocalCamera(deviceId, signal);
          if (!signal.aborted) activate();
        });
        button.disabled = added;
        button.append(element('span', '', added ? (zh ? '已添加' : 'Added') : zh ? '添加' : 'Add'));
      }
    } catch (error) {
      hint.textContent = cameraError(error);
    }
  }
  cameraEvents.addEventListener('change', refresh, { signal });
  navigator.mediaDevices?.addEventListener('devicechange', refresh, { signal });
  return card;
}

function cameraPairLink() {
  const zh = locale === 'zh';
  const title = zh ? '将手机或电脑用作摄像机' : 'Use a phone or computer as a camera';
  const qr = element('img', '');
  const copy = element('div', '');
  const hint = element('small', '');
  const link = element('a', '', zh ? '打开相机页' : 'Open camera page');
  link.insertAdjacentHTML('beforeend', glyph(Share, 14));
  link.target = '_blank';
  copy.append(hint, link);

  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  function show(origin) {
    const url = new URL(import.meta.env.BASE_URL + 'phone/?mode=node&lang=' + locale, origin);
    link.href = url.href;
    qr.alt = title;
    qr.src = pairingQR(url);
    hint.textContent =
      url.protocol !== 'https:' || (local && origin === location.origin)
        ? zh
          ? '跨设备扫码请先在局域网 HTTPS 站点打开 Lite。'
          : 'For other devices, open Lite on a shared HTTPS site first.'
        : zh
          ? '同一局域网扫码，选择镜头后在上方输入四位配对码。'
          : 'Scan on the same network, select a camera and enter the four-character code above.';
  }
  return cameraSection('camera-remote', Camera, title, async (body) => {
    if (qr.src) return;
    body.append(qr, copy);
    show(location.origin);
    if (!local || location.protocol !== 'https:') return;
    try {
      const res = await fetch(import.meta.env.BASE_URL + 'api/phone/config');
      if (!res.ok) return;
      const { origin } = await res.json();
      const site = new URL(origin);
      if (site.protocol === 'https:' && site.port === location.port) show(site.origin);
    } catch {
      /* The current site remains available for a local camera. */
    }
  });
}

function deviceRow({ label, device, robot, badge, readOnly, disconnect }) {
  const row = element(disconnect ? 'div' : 'button', 'sim2real-row');
  const info = cameraInfo({ label, device, robot, backend: 'real', badge });
  const light = element('span', 'sim2real-light');
  light.title = readOnly ? msg.robot.readOnly : msg.common.connected;
  light.setAttribute('role', 'img');
  light.setAttribute('aria-label', light.title);
  if (readOnly) light.classList.add('is-readonly');
  info.querySelector('.robot-avatar').append(light);
  row.append(info);
  if (disconnect) row.append(disconnectButton(disconnect, label));
  else row.type = 'button';
  return row;
}

function robotRow(item, disconnect) {
  const { info } = item;
  const label = info.name || robotModels[info.model]?.name || info.robot || info.model || info.id;
  const readOnly = info.controlAllowed === false;
  const row = deviceRow({
    label,
    robot: item,
    device: info.id && info.id !== label ? info.id : info.link.address,
    badge: readOnly
      ? locale === 'zh'
        ? '只读'
        : 'Read only'
      : info.link.ethernet
        ? msg.robot.ethernet
        : 'Wi-Fi',
    readOnly,
    disconnect,
  });
  row.firstChild.title = [label, info.id, info.link.address].filter(Boolean).join('\n');
  return row;
}

export function createRobotPanel({
  interaction,
  host,
  change,
  state,
  control,
  motion = false,
  pairing,
  prepare,
  prepareDevice,
  switchMode,
  hasCamera,
}) {
  const panel = document.createElement('section');
  panel.dataset.languageGroup = 'robot';
  panel.className = 'sim2real-panel panel glass';
  panel.setAttribute('aria-label', msg.robot.connectRobot);
  panel.innerHTML = `<div class="sim2real-header">
      <button type="button" class="sim2real-entry" aria-expanded="false" aria-controls="sim2real-options">
        <span class="icon" aria-hidden="true">${glyph(Connect, 20)}</span><strong>${msg.robot.connectRobot}</strong>
      </button>
      <div class="notebook-environment" translate="no" role="group" aria-label="${msg.robot.mode}">
        <button type="button" data-mode="sim" aria-pressed="true"><span>SIM</span></button>
        <button type="button" data-mode="real" aria-pressed="false"><span>REAL</span></button>
      </div>
    </div>
    <div class="sim2real-expanded" id="sim2real-options" inert><div><div class="sim2real-body">
      <div class="sim2real-status" role="status"><span></span><strong>${msg.robot.offline}</strong></div>
      <div class="sim2real-devices" hidden></div>
      <p>${motion ? msg.robot.gateway : msg.robot.notebook}</p>
      <div class="sim2real-section"><div><form class="sim2real-form">
        <label for="sim2real-code">${msg.robot.network}<br><span>${msg.robot.pairing}</span></label>
        <div class="sim2real-inputs">
          <div class="sim2real-code">
            <div aria-hidden="true">${'<span></span>'.repeat(4)}</div>
            <input id="sim2real-code" type="text" autocapitalize="characters" autocorrect="off" autocomplete="one-time-code" enterkeyhint="go" spellcheck="false" aria-label="${msg.robot.code}">
          </div>
          <input class="sim2real-ip" id="sim2real-ip" type="text" autocomplete="off" spellcheck="false" aria-label="${msg.robot.ip}" hidden>
        </div>
        <button type="button" class="sim2real-link">${msg.robot.manual}</button>
        <button type="submit" class="primary sim2real-submit" disabled>${msg.robot.connect}</button>
      </form></div></div>
      <div class="sim2real-section" inert><div><div class="sim2real-paths" role="group" aria-label="${msg.robot.select}">
        <strong>${msg.robot.select}</strong><div class="sim2real-path-list"></div>
      </div></div></div>
      <div class="sim2real-section" inert><div><div class="sim2real-verify"><span>${msg.robot.verify}</span><strong></strong><button type="button" data-verify>${msg.robot.confirm}</button></div></div></div>
      <div class="sim2real-section" inert><div><div class="sim2real-error" role="alert"></div></div></div>
      <div class="sim2real-section" inert><div><div class="sim2real-run"><strong>RUN</strong><button type="button">${msg.robot.stopControl}</button></div></div></div>
      <div class="sim2real-section" inert><div><div class="sim2real-end"></div></div></div>
    </div></div></div>`;
  const entry = panel.querySelector('.sim2real-entry'),
    expanded = panel.querySelector('.sim2real-expanded');
  if (host) entry.insertAdjacentHTML('beforeend', glyph(Down, 15));
  const form = panel.querySelector('form'),
    code = form.querySelector('#sim2real-code');
  const slots = [...code.parentElement.querySelectorAll('span')];
  const lifetime = new AbortController();
  if (!motion && hasCamera)
    form.append(
      cameraPairLink(),
      localCameras(lifetime.signal, () => switchMode(true)),
    );
  const verifyView = panel.querySelector('.sim2real-verify'),
    verifyButton = verifyView.querySelector('button');
  const paths = panel.querySelector('.sim2real-paths'),
    pathList = panel.querySelector('.sim2real-path-list');
  const label = form.querySelector('label');
  const status = panel.querySelector('.sim2real-status strong'),
    errorLabel = panel.querySelector('.sim2real-error');
  const link = panel.querySelector('.sim2real-link');
  const ip = form.querySelector('.sim2real-ip'),
    submit = form.querySelector('[type=submit]');
  const disconnect = disconnectButton();
  panel.querySelector('.sim2real-end').append(disconnect);
  const stopControl = panel.querySelector('.sim2real-run button');
  const mode = panel.querySelector('.notebook-environment');
  const title = entry.querySelector('strong');
  let sidebar;
  function syncDock() {
    panel.style.setProperty('--robot-panel-width', `${sidebar.offsetWidth}px`);
    sidebar.style.setProperty('--robot-panel-height', `${panel.offsetHeight}px`);
  }
  const dockObserver = new ResizeObserver(syncDock);
  function placePanel() {
    const focused = panel.contains(document.activeElement) ? document.activeElement : null;
    if (mobileWorkspace.matches) {
      dockObserver.disconnect();
      sidebar.style.removeProperty('--robot-panel-height');
      sidebar.prepend(panel);
    } else {
      sidebar.after(panel);
      syncDock();
      dockObserver.observe(sidebar);
      dockObserver.observe(panel);
    }
    focused?.focus({ preventScroll: true });
  }
  const sdkList = document.createElement('div');
  function renderSDK() {
    sdkList.hidden = !sdk.devices.size;
    sdkList.replaceChildren();
    for (const item of sdk.devices.values()) {
      sdkList.append(robotRow(item, () => item.connection.disconnect()));
    }
  }
  function mountPanel(anchor) {
    if (motion) {
      sdkList.className = 'sim2real-devices';
      panel.querySelector('.sim2real-body p').after(sdkList);
      sdk.onDisconnect = renderSDK;
      renderSDK();
    }
    if (hasCamera) cameraEvents.addEventListener('change', renderDevices);
    renderDevices();
    if (host) host.node.prepend(panel);
    else {
      sidebar = anchor.parentElement;
      placePanel();
      mobileWorkspace.addEventListener('change', placePanel);
    }
    document.addEventListener('pointerdown', dismissOutside, true);
    document.addEventListener('focusin', dismissOutside, true);
  }
  function unmountPanel() {
    cameraEvents.removeEventListener('change', renderDevices);
    if (sdk.onDisconnect === renderSDK) sdk.onDisconnect = null;
    if (inline) show(false, false);
    host?.togglePanel(entry, expanded, false);
    mobileWorkspace.removeEventListener('change', placePanel);
    document.removeEventListener('pointerdown', dismissOutside, true);
    document.removeEventListener('focusin', dismissOutside, true);
    dockObserver.disconnect();
    sidebar?.style.removeProperty('--robot-panel-height');
    sidebar = null;
    if (!host?.node.inert) panel.remove();
  }
  mode.onclick = (event) => {
    const button = event.target.closest('[data-mode]');
    if (!button || button.disabled) return;
    const real = button.dataset.mode === 'real';
    if (selected || hasCamera?.()) {
      show(false);
      switchMode(real);
    } else show(real);
  };
  function selectMode(real) {
    for (const button of mode.querySelectorAll('button'))
      setPressed(button, (button.dataset.mode === 'real') === real);
  }
  let currentMode;
  function updateMode(session) {
    currentMode = session;
    const connected = !!session;
    const previous = title.textContent;
    if (!connected || session.cameraOnly)
      title.textContent = pending ? msg.robot.connecting : msg.robot.connectRobot;
    else if (session.returning) title.textContent = msg.robot.returning;
    else if (motion) title.textContent = session.real ? msg.robot.tracking : msg.robot.holding;
    else if (host && session.real && controlAllowed) title.textContent = msg.createMode.realControl;
    else title.textContent = controlAllowed ? msg.common.connected : msg.robot.readOnly;
    if (previous !== title.textContent && !transition.reduced()) {
      title.animate(
        [
          { opacity: 0, translate: '0 4px' },
          { opacity: 1, translate: '0 0' },
        ],
        transition.panel,
      );
    }
    entry.title = remote && selected ? selected.info.id : msg.robot.connectRobot;
    for (const button of mode.querySelectorAll('button')) {
      const real = button.dataset.mode === 'real';
      button.disabled = pending || !!session?.returning || !!session?.switching;
      button.classList.toggle('is-live', real && connected);
    }
    selectMode(
      session?.switching
        ? session.switching === 'real'
        : !!session?.real || (!connected && (pending || !expanded.inert)),
    );
  }
  let remote,
    manual = false,
    pending = false,
    disposed = false,
    approval,
    pathChoice,
    controlAllowed;
  const pool = motion ? { devices: new Map() } : sdk;
  const { devices } = pool;
  function refresh() {
    stopControl.closest('.sim2real-section').inert =
      pending || !remote || !(selected?.running || selected?.acquiring);
    stopControl.disabled = !!selected?.stopping;
  }
  const listener = { state, control, closed, refresh };
  pool.listener = listener;
  const list = panel.querySelector('.sim2real-devices');
  let selected;
  function select(item, reason, activate = true) {
    const changed = selected !== item;
    pool.selected = selected = item;
    remote = item.connection;
    const { info } = item;
    controlAllowed = info.controlAllowed !== false;
    expanded.classList.remove('is-connecting');
    error();
    renderForm();
    if (changed || (activate && !motion)) change(item, reason, [...devices.values()], activate);
    else updateMode(currentMode);
  }
  function renderDevices() {
    const nodes = Map.groupBy(hasCamera ? realCameras() : [], (camera) => camera.connection);
    const count = devices.size + nodes.size;
    panel.classList.toggle('is-connected', !!count);
    list.hidden = !count;
    status.parentElement.hidden = !!count && !pending && !disconnect.disabled;
    list.replaceChildren();
    if (!count) {
      if (!pending && !disconnect.disabled) status.textContent = msg.robot.offline;
      return;
    }
    list.inert = pending || disconnect.disabled;
    const zh = locale === 'zh';
    const header = element('div', 'sim2real-list-title', zh ? '已连接设备' : 'Connected devices');
    header.append(element('span', '', count));
    list.append(header);
    for (const item of devices.values()) {
      const button = robotRow(item);
      setPressed(button, remote === item.connection);
      button.onclick = () => select(item);
      list.append(button);
    }
    for (const [connection, cameras] of nodes) {
      list.append(
        deviceRow({
          label: cameras[0].nodeName,
          device: cameras.map((c) => c.note || c.label || c.name).join(zh ? '、' : ', '),
          badge: zh ? cameras.length + ' 路' : cameras.length + (cameras.length === 1 ? ' lens' : ' lenses'),
          disconnect: () => connection.disconnect(),
        }),
      );
    }
    if (remote && !pending) {
      const add = element('button', 'sim2real-add');
      add.type = 'button';
      add.innerHTML = glyph(Plus, 15);
      add.append(zh ? '连接其他设备' : 'Connect another device');
      add.onclick = () => addDevice();
      list.append(add);
    }
  }
  let inline;
  function closeInline(event) {
    if (event.newState === 'closed') show(false, false);
  }
  function addDevice(popup, trigger) {
    if (inline && popup) return show(false);
    if (popup) {
      host.togglePanel(entry, expanded, false);
      inline = trigger;
      trigger.setAttribute('aria-expanded', 'true');
      popup.append(expanded);
      popup.addEventListener('beforetoggle', closeInline);
    }
    if (pending) return show(true);
    remote = null;
    manual = false;
    ip.value = code.value = '';
    showCode();
    error();
    renderForm();
    show(true, false);
    focusInput();
  }
  function closed(item, reason, paired) {
    if (disposed || (!paired && remote !== item.connection)) return;
    if (remote === item.connection) stop(reason);
    else {
      if (selected === item) selected = pool.selected;
      change(selected ?? null, reason, [...devices.values()]);
      renderDevices();
    }
  }
  const focusInput = () => (manual ? ip : code).focus({ preventScroll: true });
  const show = (value, focus = true) => {
    const moveFocus = expanded.contains(document.activeElement);
    const trigger = inline ?? entry;
    panel.classList.toggle('is-expanded', value);
    entry.setAttribute('aria-expanded', String(value && !inline));
    expanded.inert = !value;
    if (!inline) host?.togglePanel(entry, expanded, value);
    else if (!value) {
      inline.setAttribute('aria-expanded', 'false');
      inline = null;
      expanded.parentElement.removeEventListener('beforetoggle', closeInline);
      panel.append(expanded);
    }
    if (!value && pending) stop();
    if (!selected) selectMode(currentMode?.real || value);
    if (!value && !remote && selected && !pending) select(selected, null, false);
    if (!focus) return;
    if (value) {
      if (approval || remote)
        (pathList.querySelector('button:enabled') || (approval ? verifyButton : disconnect)).focus({
          preventScroll: true,
        });
      else focusInput();
    } else if (moveFocus) trigger.focus({ preventScroll: true });
  };
  function error(text = '') {
    errorLabel.textContent = text;
    errorLabel.closest('.sim2real-section').inert = !text;
  }
  function stop(reason) {
    const restoreFocus = expanded.contains(document.activeElement) && !expanded.inert;
    const before = remote;
    remote = null;
    const cancellation = new DOMException(msg.phone.canceled, 'AbortError');
    approval?.reject(cancellation);
    pathChoice?.reject(cancellation);
    approval = pathChoice = null;
    pathList.replaceChildren();
    devices.delete(before);
    before?.close();
    if (!pending || !reason) code.value = '';
    showCode();
    pending = false;
    expanded.classList.remove('is-connecting');
    renderForm();
    if (restoreFocus) {
      focusInput();
      if (!manual) code.select();
    }
    const next = devices.get(selected?.connection) ?? devices.values().next().value;
    if (next) select(next, reason, false);
    else {
      updateMode(null);
      if (selected) {
        selected = null;
        change(null, reason, []);
      }
    }
    if (reason?.message && reason.name !== 'AbortError' && !disposed) {
      error(reason.message);
      if (expanded.inert) show(true, false);
    }
  }
  function updateSubmit() {
    submit.disabled = manual ? !ip.value.trim() : code.value.length !== slots.length;
  }
  function renderForm() {
    refresh();
    renderDevices();
    form.closest('.sim2real-section').inert = pending || !!remote;
    verifyView.closest('.sim2real-section').inert = !approval;
    paths.closest('.sim2real-section').inert = !pathChoice;
    disconnect.closest('.sim2real-section').inert = !pending && !remote;
    setDisconnectAction(disconnect, pending);
    code.parentElement.hidden = manual;
    ip.hidden = !manual;
    label.htmlFor = manual ? ip.id : code.id;
    label.lastElementChild.textContent = manual ? msg.robot.prompt : msg.robot.pairing;
    link.textContent = manual ? msg.robot.useCode : msg.robot.manual;
    updateSubmit();
  }
  function selectPath(options) {
    return new Promise((resolve, reject) => {
      pathChoice = { reject };
      status.textContent = msg.robot.waiting;
      for (const option of options) {
        const button = document.createElement('button');
        button.type = 'button';
        const address = document.createElement('span');
        address.textContent = option.address;
        const label = document.createElement('span');
        label.className = option.ethernet ? 'sim2real-link-type' : 'sim2real-path-wifi';
        label.textContent = option.ethernet ? msg.robot.ethernet : 'Wi-Fi';
        button.append(address, label);
        button.onclick = () => {
          pathChoice = null;
          status.textContent = msg.robot.connecting;
          pathList.replaceChildren();
          renderForm();
          disconnect.focus({ preventScroll: true });
          resolve(option.address);
        };
        pathList.append(button);
      }
      renderForm();
      if (!expanded.inert && expanded.contains(document.activeElement)) {
        (pathList.querySelector('button:enabled') || disconnect).focus({ preventScroll: true });
      }
    });
  }
  async function start(values, preferredAddress) {
    if (pending || remote || disposed) return;
    const moveFocus = form.contains(document.activeElement);
    pending = true;
    updateMode(currentMode);
    error();
    expanded.classList.add('is-connecting');
    status.textContent = msg.robot.connecting;
    renderForm();
    if (moveFocus) disconnect.focus({ preventScroll: true });
    let connection = null;
    try {
      const item = openDevice(pool, motion);
      connection = item.connection;
      remote = connection;
      const [model, info] = await Promise.all([
        prepare?.(),
        connection.connect({
          ...values,
          cameras: !motion && hasCamera && values.code ? cameraSession(connection) : null,
          preferredAddress,
          selectPath,
          verify: (value) =>
            new Promise((resolve, reject) => {
              approval = { resolve, reject, value };
              verifyView.querySelector('strong').textContent = value;
              renderForm();
              if (document.activeElement === disconnect) verifyButton.focus({ preventScroll: true });
            }),
        }),
      ]);
      if (connection !== remote) return;
      if (info.cameraNode) {
        pending = false;
        remote = null;
        expanded.classList.remove('is-connecting');
        code.value = '';
        showCode();
        renderForm();
        updateMode(currentMode);
        switchMode(true);
        return;
      }
      const prepared = motion ? { model } : await prepareDevice(info);
      if (connection !== remote) return;
      pending = false;
      Object.assign(item, { info, ...prepared });
      devices.set(connection, item);
      select(item);
    } catch (reason) {
      if (!connection || connection === remote) stop(reason);
    }
  }
  function dismissOutside(event) {
    const target = event.target;
    if (
      expanded.inert ||
      expanded.contains(target) ||
      (inline ? expanded.parentElement : entry).contains(target) ||
      (!inline && mode.contains(target))
    )
      return;
    show(false, false);
  }
  entry.onclick = () => show(expanded.inert);
  panel.onkeydown = (event) => {
    if (event.key === 'Escape') show(false);
  };
  verifyButton.onclick = () => {
    const task = approval;
    if (!task) return;
    approval = null;
    task.resolve(task.value);
    renderForm();
    disconnect.focus({ preventScroll: true });
  };
  function showCode() {
    const selected = Math.min(code.selectionStart, slots.length - 1);
    slots.forEach((slot, i) => {
      slot.textContent = code.value[i] || '';
      slot.classList.toggle('is-current', i === selected || (i > selected && i < code.selectionEnd));
    });
  }
  const clean = (value) =>
    value
      .normalize('NFKC')
      .replace(/[^a-zA-Z0-9]/g, '')
      .toUpperCase();
  function normalizeCode() {
    const caret = clean(code.value.slice(0, code.selectionStart)).length;
    code.value = clean(code.value).slice(0, slots.length);
    code.setSelectionRange(caret, caret);
    error();
    showCode();
    updateSubmit();
  }
  code.onpaste = (event) => {
    const text = event.clipboardData.getData('text').trim();
    const value = clean(text.match(/[?&]pair=([^&#]+)/i)?.[1] ?? text);
    event.preventDefault();
    if (!value || value.length > slots.length) return;
    const start = value.length === slots.length ? 0 : code.selectionStart;
    code.setRangeText(value, start, Math.max(code.selectionEnd, start + value.length), 'end');
    normalizeCode();
  };
  code.onkeydown = (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const key =
      event.key === 'Process' || event.key === 'Unidentified'
        ? event.code.match(/^(?:Key|Digit|Numpad)([A-Z0-9])$/)?.[1]
        : event.key;
    if (key?.length !== 1) return;
    event.preventDefault();
    const start = code.selectionStart;
    if (event.repeat || start === slots.length || !clean(key)) return;
    code.setRangeText(key, start, Math.max(code.selectionEnd, start + 1), 'end');
    normalizeCode();
  };
  code.oninput = (event) => {
    if (!event.isComposing) normalizeCode();
  };
  code.addEventListener('compositionend', normalizeCode);
  code.onfocus = code.onselect = code.onkeyup = showCode;
  code.onpointerdown = (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    focusInput();
    const slot = slots.findIndex((item) => event.clientX <= item.getBoundingClientRect().right);
    const index = Math.min(slot < 0 ? slots.length - 1 : slot, code.value.length);
    code.setSelectionRange(index, Math.min(index + 1, code.value.length));
    showCode();
  };
  ip.oninput = updateSubmit;
  form.onsubmit = (event) => {
    event.preventDefault();
    if (!submit.disabled) start(manual ? { ip: ip.value.trim() } : { code: code.value });
  };
  link.onclick = () => {
    manual = !manual;
    error();
    renderForm();
    focusInput();
  };
  async function disconnectRobot() {
    error();
    const connection = remote;
    if (!connection || pending) {
      stop();
      return;
    }
    disconnect.disabled = true;
    status.parentElement.hidden = false;
    list.inert = true;
    mode.inert = true;
    status.textContent = !motion && controlAllowed ? msg.robot.releasing : msg.robot.closing;
    try {
      await connection.disconnect();
    } catch (reason) {
      if (remote === connection) {
        error(reason.message);
        if (disposed) {
          stop(reason);
          throw reason;
        }
      }
    } finally {
      disconnect.disabled = false;
      renderDevices();
      mode.inert = false;
    }
  }
  stopControl.onclick = async () => {
    const item = selected;
    if (!item || item.stopping || !(item.running || item.acquiring)) return;
    item.stopping = true;
    const lease = item.lease;
    item.acquiring = item.lease = null;
    refresh();
    try {
      control?.({ event: 'standby', lease, error: msg.robot.ended }, item);
      if (item.releasing) await item.releasing;
      await item.connection.request('exit');
      item.standby();
    } catch (reason) {
      if (item === selected) error(reason.message);
    } finally {
      item.stopping = false;
      pool.listener?.refresh();
    }
  };
  disconnect.onclick = () => (pending ? show(false) : disconnectRobot());
  let detachedLanguage = msg;
  mountPanel(interaction);
  if (pool.selected) select(pool.selected, null, false);
  if (pairing) {
    show(true, false);
    code.value = pairing.code;
    showCode();
    void start({ code: pairing.code }, pairing.address);
  }
  return {
    open: () => show(true),
    updateMode,
    addDevice,
    select,
    mount(anchor, nextHost) {
      host = nextHost;
      if (detachedLanguage !== msg) updateLabels(detachedLanguage, panel);
      mountPanel(anchor);
    },
    detach() {
      show(false);
      detachedLanguage = msg;
      unmountPanel();
    },
    disconnect: disconnectRobot,
    dispose() {
      if (disposed) return;
      disposed = true;
      lifetime.abort();
      if (pool.listener === listener) pool.listener = null;
      unmountPanel();
      if (pending) stop();
      if (!motion) return;
      for (const { connection } of devices.values()) {
        if (connection !== remote || !disconnect.disabled)
          void connection.disconnect().catch(() => connection.close());
      }
      devices.clear();
    },
  };
}
