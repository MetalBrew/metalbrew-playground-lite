import { setPressed } from '../ui/choice-state.js';
import { motion as transition } from '../ui/lite-motion.js';
import { locale, msg, updateLabels } from '../locales/index.js';
import './style.css';
import Down from '@icon-park/svg/es/icons/Down';
import Connect from '@icon-park/svg/es/icons/Connect';
import { renderGlyph as glyph } from '../ui/lite-icons.js';
import { mobileWorkspace } from '../ui/mobile-layout.js';
import { sessionEndButton } from '../teleop/controls.js';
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
      <div class="sim2real-status" role="status"><span></span><strong>${msg.robot.offline}</strong><span class="sim2real-link-type" hidden></span><span class="sim2real-device" translate="no"></span></div>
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
      <div class="sim2real-section" inert><div><div class="sim2real-end">${sessionEndButton(msg.robot.disconnect)}</div></div></div>
    </div></div></div>`;
  const entry = panel.querySelector('.sim2real-entry'),
    expanded = panel.querySelector('.sim2real-expanded');
  if (host) entry.insertAdjacentHTML('beforeend', glyph(Down, 15));
  const form = panel.querySelector('form'),
    code = form.querySelector('#sim2real-code');
  const slots = [...code.parentElement.querySelectorAll('span')];
  const verifyView = panel.querySelector('.sim2real-verify'),
    verifyButton = verifyView.querySelector('button');
  const paths = panel.querySelector('.sim2real-paths'),
    pathList = panel.querySelector('.sim2real-path-list');
  const linkType = panel.querySelector('.sim2real-status .sim2real-link-type');
  const label = form.querySelector('label');
  const status = panel.querySelector('.sim2real-status strong'),
    errorLabel = panel.querySelector('.sim2real-error');
  const device = panel.querySelector('.sim2real-device'),
    link = panel.querySelector('.sim2real-link');
  const ip = form.querySelector('.sim2real-ip'),
    submit = form.querySelector('[type=submit]');
  const disconnect = panel.querySelector('.session-end');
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
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = msg.robot.disconnect + ' · SDK ' + item.id;
      button.title = item.info.link.address;
      button.onclick = () => item.connection.disconnect();
      sdkList.append(button);
    }
  }
  function mountPanel(anchor) {
    if (motion) {
      sdkList.className = 'sim2real-devices';
      panel.querySelector('.sim2real-body p').after(sdkList);
      sdk.onDisconnect = renderSDK;
      renderSDK();
    }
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
    if (selected) {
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
    if (!connected) title.textContent = pending ? msg.robot.connecting : msg.robot.connectRobot;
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
    entry.title = device.textContent || msg.robot.connectRobot;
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
    linkType.textContent = info.link.ethernet ? msg.robot.ethernet : 'Wi-Fi';
    linkType.hidden = false;
    expanded.classList.remove('is-connecting');
    panel.classList.add('is-connected');
    status.textContent = controlAllowed ? msg.common.connected : msg.robot.readOnly;
    device.textContent = motion ? info.id : `${info.robot} · ${info.id}`;
    error();
    renderForm();
    if (changed || (activate && !motion)) change(item, reason, [...devices.values()], activate);
    else updateMode(currentMode);
  }
  function renderDevices() {
    list.hidden = !devices.size;
    list.replaceChildren();
    if (list.hidden) return;
    list.inert = pending || disconnect.disabled;
    for (const item of devices.values()) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = item.id ?? item.info.id;
      button.title = item.info.link?.address || item.info.robot;
      setPressed(button, remote === item.connection);
      button.onclick = () => select(item);
      list.append(button);
    }
    const add = document.createElement('button');
    add.type = 'button';
    add.title = msg.robot.connectRobot;
    add.textContent = '+';
    add.disabled = !remote;
    add.onclick = () => addDevice();
    list.append(add);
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
    if (!selected) selectMode(value);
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
    status.textContent = msg.robot.offline;
    device.textContent = '';
    linkType.hidden = true;
    panel.classList.remove('is-connected');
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
    disconnect.lastElementChild.textContent = pending ? msg.robot.cancel : msg.robot.disconnect;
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
      const prepared = motion ? { model } : await prepareDevice(info);
      if (connection !== remote) return;
      pending = false;
      Object.assign(item, { info, ...prepared });
      devices.set(connection, item);
      select(item);
      if (controlAllowed) show(false);
    } catch (reason) {
      if (!connection || connection === remote) stop(reason);
    }
  }
  function dismissOutside(event) {
    const target = event.target;
    if (
      expanded.inert ||
      expanded.contains(target) ||
      (inline ?? entry).contains(target) ||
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
    const previousStatus = status.textContent;
    disconnect.disabled = true;
    list.inert = true;
    mode.inert = true;
    status.textContent = !motion && controlAllowed ? msg.robot.releasing : msg.robot.closing;
    try {
      await connection.disconnect();
    } catch (reason) {
      if (remote === connection) {
        status.textContent = previousStatus;
        error(reason.message);
        if (disposed) {
          stop(reason);
          throw reason;
        }
      }
    } finally {
      list.inert = false;
      disconnect.disabled = false;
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
