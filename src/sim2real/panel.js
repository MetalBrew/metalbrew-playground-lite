import { setPressed } from '../ui/choice-state.js';
import { msg, updateLabels } from '../locales/index.js';
import './style.css';
import Down from '@icon-park/svg/es/icons/Down';
import Connect from '@icon-park/svg/es/icons/Connect';
import { renderGlyph as glyph } from '../ui/lite-icons.js';
import { mobileWorkspace } from '../ui/mobile-layout.js';
import { sessionEndButton } from '../teleop/controls.js';
import { openRobot } from './connection.js';

export function createRobotPanel({ interaction, host, change, state, control, motion = false, pairing, beforeDisconnect, prepare, switchMode }) {
  const panel = document.createElement('section');
  panel.dataset.languageGroup = 'robot';
  panel.className = 'sim2real-panel panel glass';
  panel.setAttribute('aria-label', msg.robot.connectRobot);
  panel.innerHTML = `<div class="sim2real-header">
      <button type="button" class="sim2real-entry" aria-expanded="false" aria-controls="sim2real-options">
        <span class="icon" aria-hidden="true">${glyph(Connect, 20)}</span><strong>${msg.robot.connectRobot}</strong>
      </button>
      <div class="notebook-environment" role="group" aria-label="${msg.robot.mode}">
        <button type="button" data-mode="sim" aria-pressed="true"><span>SIM</span></button>
        <button type="button" data-mode="real" aria-pressed="false"><span>REAL</span></button>
      </div>
    </div>
    <div class="sim2real-expanded" id="sim2real-options" inert><div><div class="sim2real-body">
      <div class="sim2real-status" role="status"><span></span><strong>${msg.robot.offline}</strong><span class="sim2real-ethernet" hidden>${msg.robot.ethernet}</span><span class="sim2real-device" translate="no"></span></div>
      <p>${motion ? msg.robot.gateway : msg.robot.notebook}</p>
      <div class="sim2real-section"><div><form class="sim2real-form">
        <label for="sim2real-code">${msg.robot.network}<br><span>${msg.robot.pairing}</span></label>
        <div class="sim2real-inputs">
          <div class="sim2real-code">
            <div aria-hidden="true">${'<span></span>'.repeat(4)}</div>
            <input id="sim2real-code" type="text" autocapitalize="characters" autocomplete="off" spellcheck="false" aria-label="${msg.robot.code}">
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
      <div class="sim2real-section" inert><div><div class="sim2real-end">${sessionEndButton(msg.robot.disconnect)}</div></div></div>
    </div></div></div>`;
  const entry = panel.querySelector('.sim2real-entry'), expanded = panel.querySelector('.sim2real-expanded');
  if (host) entry.insertAdjacentHTML('beforeend', glyph(Down, 15));
  const form = panel.querySelector('form'), code = form.querySelector('#sim2real-code');
  const slots = [...code.parentElement.querySelectorAll('span')];
  const verifyView = panel.querySelector('.sim2real-verify'), verifyButton = verifyView.querySelector('button');
  const paths = panel.querySelector('.sim2real-paths'), pathList = panel.querySelector('.sim2real-path-list');
  const ethernet = panel.querySelector('.sim2real-status .sim2real-ethernet');
  const label = form.querySelector('label');
  const status = panel.querySelector('.sim2real-status strong'), errorLabel = panel.querySelector('.sim2real-error');
  const device = panel.querySelector('.sim2real-device'), link = panel.querySelector('.sim2real-link');
  const ip = form.querySelector('.sim2real-ip'), submit = form.querySelector('[type=submit]');
  const disconnect = panel.querySelector('.session-end');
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
  function mountPanel(anchor) {
    if (host) host.prepend(panel);
    else {
      sidebar = anchor.parentElement;
      placePanel();
      mobileWorkspace.addEventListener('change', placePanel);
    }
    document.addEventListener('pointerdown', dismissOutside, true);
    document.addEventListener('focusin', dismissOutside, true);
  }
  function unmountPanel() {
    mobileWorkspace.removeEventListener('change', placePanel);
    document.removeEventListener('pointerdown', dismissOutside, true);
    document.removeEventListener('focusin', dismissOutside, true);
    dockObserver.disconnect();
    sidebar?.style.removeProperty('--robot-panel-height');
    sidebar = null;
    panel.remove();
  }
  mode.onclick = (event) => {
    const button = event.target.closest('[data-mode]');
    if (!button || button.disabled) return;
    const real = button.dataset.mode === 'real';
    if (!remote) show(real);
    else switchMode(real);
  };
  function selectMode(real) {
    for (const button of mode.querySelectorAll('button')) setPressed(button, (button.dataset.mode === 'real') === real);
  }
  function updateMode(session) {
    const connected = !!session;
    if (!connected) title.textContent = pending ? msg.robot.connecting : msg.robot.connectRobot;
    else if (session.returning) title.textContent = msg.robot.returning;
    else if (motion) title.textContent = session.real ? msg.robot.tracking : msg.robot.holding;
    else if (host && session.real && controlAllowed) title.textContent = msg.createMode.realControl;
    else title.textContent = controlAllowed ? msg.common.connected : msg.robot.readOnly;
    entry.title = device.textContent || msg.robot.connectRobot;
    for (const button of mode.querySelectorAll('button')) {
      const real = button.dataset.mode === 'real';
      button.disabled = pending || !!session?.returning || !!session?.switching;
      button.classList.toggle('is-live', real && connected);
    }
    selectMode(connected ? !!session.real : pending || !expanded.inert);
  }
  let remote, manual = false, pending = false, disposed = false, approval, pathChoice, controlAllowed;
  const focusInput = () => (manual ? ip : code).focus({ preventScroll: true });
  const show = (value, focus = true) => {
    const moveFocus = panel.contains(document.activeElement);
    panel.classList.toggle('is-expanded', value);
    entry.setAttribute('aria-expanded', String(value));
    expanded.inert = !value;
    if (!remote && !pending) selectMode(value);
    if (!focus) return;
    if (value) {
      if (approval || remote) (pathList.querySelector('button:enabled') || (approval ? verifyButton : disconnect)).focus({ preventScroll: true });
      else focusInput();
    } else if (moveFocus) entry.focus({ preventScroll: true });
  };
  function error(text = '') { errorLabel.textContent = text; errorLabel.closest('.sim2real-section').inert = !text; }
  function stop(reason) {
    const restoreFocus = panel.contains(document.activeElement) && panel.classList.contains('is-expanded');
    const before = remote;
    remote = null;
    const cancellation = new DOMException(msg.phone.canceled, 'AbortError');
    approval?.reject(cancellation);
    pathChoice?.reject(cancellation);
    approval = pathChoice = null;
    pathList.replaceChildren();
    before?.close();
    if (!pending || !reason) code.value = '';
    showCode();
    pending = false;
    status.textContent = msg.robot.offline;
    device.textContent = '';
    ethernet.hidden = true;
    panel.classList.remove('is-connected', 'is-connecting');
    renderForm();
    if (restoreFocus) {
      focusInput();
      if (!manual) code.select();
    }
    updateMode(null);
    change(null, reason);
    if (reason?.message && reason.name !== 'AbortError' && !disposed) {
      error(reason.message);
      if (expanded.inert) show(true, false);
    }
  }
  function updateSubmit() { submit.disabled = manual ? !ip.value.trim() : code.value.length !== slots.length; }
  function renderForm() {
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
  function selectPath(options, preferredAddress) {
    if (options.some(path => path.address === preferredAddress)) return preferredAddress;
    return new Promise((resolve, reject) => {
      pathChoice = { reject };
      status.textContent = msg.robot.waiting;
      for (const option of options) {
        const button = document.createElement('button');
        button.type = 'button';
        const address = document.createElement('span');
        address.textContent = option.address;
        const label = document.createElement('span');
        label.className = option.ethernet ? 'sim2real-ethernet' : 'sim2real-path-wifi';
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
      if (panel.classList.contains('is-expanded') && panel.contains(document.activeElement)) {
        (pathList.querySelector('button:enabled') || disconnect).focus({ preventScroll: true });
      }
    });
  }
  async function start(values, preferredAddress) {
    if (pending || remote || disposed) return;
    const moveFocus = form.contains(document.activeElement);
    pending = true;
    updateMode(null);
    error();
    panel.classList.add('is-connecting');
    status.textContent = msg.robot.connecting;
    renderForm();
    if (moveFocus) disconnect.focus({ preventScroll: true });
    let connection = null;
    try {
      connection = openRobot({ onState: state, onControl: control, onClose: stop, motion });
      remote = connection;
      const model = prepare ? await prepare() : undefined;
      if (connection !== remote) return;
      const info = await connection.connect({
        ...values,
        selectPath: options => selectPath(options, preferredAddress),
        verify: (value) => new Promise((resolve, reject) => {
          approval = { resolve, reject, value };
          verifyView.querySelector('strong').textContent = value;
          renderForm();
          if (document.activeElement === disconnect) verifyButton.focus({ preventScroll: true });
        }),
      });
      if (connection !== remote) return;
      pending = false;
      controlAllowed = info.controlAllowed !== false;
      ethernet.hidden = !info.link?.ethernet;
      panel.classList.remove('is-connecting');
      panel.classList.add('is-connected');
      status.textContent = controlAllowed ? msg.common.connected : msg.robot.readOnly;
      device.textContent = motion ? info.id : `${info.robot} · ${info.id}`;
      renderForm();
      change({ connection, info, model });
      if (controlAllowed) show(false);
    } catch (reason) {
      if (!connection || connection === remote) stop(reason);
    }
  }
  function dismissOutside(event) {
    if (pending || remote || expanded.inert || panel.contains(event.target)) return;
    const complete = manual ? /^(?:https?:\/\/)?(?:\d{1,3}(?:\.\d{1,3}){3}|\[[a-f\d:]+\])(?::\d+)?\/?$/i.test(ip.value.trim()) : !submit.disabled;
    if (!complete) show(false, false);
  }
  entry.onclick = () => show(expanded.inert);
  panel.onkeydown = (event) => { if (event.key === 'Escape') show(false); };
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
  const clean = value => value.replace(/[^a-zA-Z0-9ａ-ｚＡ-Ｚ０-９]/g, '').normalize('NFKC').toUpperCase().slice(0, slots.length);
  function normalizeCode() {
    const caret = clean(code.value.slice(0, code.selectionStart)).length;
    code.value = clean(code.value);
    code.setSelectionRange(caret, caret);
    showCode();
    updateSubmit();
  }
  // Some IMEs commit text even after a canceled keydown. While typing on a
  // physical keyboard only the key handler may write to the field.
  const heldKeys = new Set();
  code.onblur = () => {
    heldKeys.clear();
    code.readOnly = false;
  };
  code.onkeyup = event => {
    heldKeys.delete(event.code);
    showCode();
  };
  code.onkeydown = event => {
    if (!event.code || event.code === 'Unidentified') {
      code.readOnly = false;
      return;
    }
    const shortcut = event.ctrlKey || event.metaKey || event.altKey;
    let key = event.key;
    if (!key || key === 'Process' || key === 'Unidentified') {
      if (!/^(?:Key[A-Z]|(?:Digit|Numpad)[0-9])$/.test(event.code)) return;
      if (event.shiftKey && event.code.startsWith('Digit')) return event.preventDefault();
      key = event.code.slice(-1);
    }
    code.readOnly = !shortcut && key.length === 1;
    if (!code.readOnly) return;
    event.preventDefault();
    if (event.repeat || heldKeys.has(event.code)) return;
    heldKeys.add(event.code);
    const character = clean(key);
    if (!character || code.selectionStart >= slots.length) return;
    code.setRangeText(character, code.selectionStart, Math.max(code.selectionEnd, code.selectionStart + 1), 'end');
    showCode();
    updateSubmit();
  };
  code.onbeforeinput = event => {
    if (event.data && !event.isComposing && !clean(event.data)) event.preventDefault();
  };
  code.oninput = event => { if (!event.isComposing) normalizeCode(); };
  code.addEventListener('compositionend', normalizeCode);
  code.onfocus = code.onselect = showCode;
  code.onpointerdown = event => {
    code.readOnly = false;
    if (event.button !== 0) return;
    event.preventDefault();
    focusInput();
    const slot = slots.findIndex(item => event.clientX <= item.getBoundingClientRect().right);
    const index = Math.min(slot < 0 ? slots.length - 1 : slot, code.value.length);
    code.setSelectionRange(index, Math.min(index + 1, code.value.length));
    showCode();
  };
  ip.oninput = updateSubmit;
  form.onsubmit = (event) => {
    event.preventDefault();
    if (!submit.disabled) start(manual ? { ip: ip.value.trim() } : { code: code.value });
  };
  link.onclick = () => { manual = !manual; error(); renderForm(); focusInput(); };
  async function disconnectRobot() {
    error();
    const connection = remote;
    if (!connection || pending) { stop(); return; }
    const previousStatus = status.textContent;
    disconnect.disabled = true;
    mode.inert = true;
    status.textContent = !motion && controlAllowed ? msg.robot.releasing : msg.robot.closing;
    try {
      const closing = connection.disconnect();
      beforeDisconnect?.();
      await closing;
    } catch (reason) {
      if (remote === connection) {
        status.textContent = previousStatus;
        error(reason.message);
        if (disposed) { stop(reason); throw reason; }
      }
    }
    finally { disconnect.disabled = false; mode.inert = false; }
  }
  disconnect.onclick = disconnectRobot;
  let detachedLanguage = msg;
  mountPanel(interaction);
  if (pairing) {
    show(true, false);
    code.value = pairing.code;
    showCode();
    void start({ code: pairing.code }, pairing.address);
  }
  return { updateMode, mount(anchor, nextHost) {
    host = nextHost;
    if (detachedLanguage !== msg) updateLabels(detachedLanguage, panel);
    mountPanel(anchor);
  }, detach() { show(false); detachedLanguage = msg; unmountPanel(); }, disconnect: disconnectRobot, dispose() {
    disposed = true;
    unmountPanel();
    if (!disconnect.disabled) void disconnectRobot().catch(console.error);
  } };
}
