import { msg } from '../language.js';
import './style.css';
import Connect from '@icon-park/svg/es/icons/Connect';
import ArrowRight from '@icon-park/svg/es/icons/ArrowRight';
import { renderGlyph as glyph } from '../lite-icons.js';
import { icon } from '../runtime.js';
import { sessionEndButton } from '../teleop-controls.js';
import { openRobot } from './connection.js';

export function createRobotPanel({ interaction, change, state, control, motion = false, beforeDisconnect, prepare, switchMode }) {
  const panel = document.createElement('section');
  panel.className = 'sim2real-panel panel glass';
  panel.setAttribute('aria-label', msg.robot.connectRobot);
  panel.innerHTML = `<button type="button" class="sim2real-entry" aria-label="${msg.robot.connectRobot}" aria-expanded="false" aria-controls="sim2real-options"></button>
    <div class="sim2real-header">
      <span class="sim2real-symbol icon" aria-hidden="true">${glyph(Connect, 30)}</span>
      <div class="sim2real-heading"><div class="sim2real-title"><strong>${msg.robot.connectRobot}</strong><span class="sim2real-ethernet" hidden>${msg.robot.ethernet}</span></div>${motion ? `<div class="sim2real-subtitle"><div>${msg.robot.gateway}</div></div>` : `<div class="sim2real-subtitle"><div>${msg.robot.sim2real}</div></div>`}</div>
      <span class="sim2real-arrow icon" aria-hidden="true">${glyph(ArrowRight, 23)}</span>
      <button type="button" class="sim2real-close panel-close" aria-label="${msg.robot.collapse}" inert>${icon('close', 17)}</button>
    </div>
    <div class="sim2real-expanded" id="sim2real-options" inert><div><div class="sim2real-body">
      <div class="sim2real-status" role="status"><span></span><strong>${msg.robot.offline}</strong><span class="sim2real-device"></span></div>
      ${motion ? `<div class="sim2real-mode" hidden>
        <div class="notebook-environment" role="group" aria-label="${msg.robot.mode}">
          <button type="button" data-mode="sim" aria-pressed="true">SIM</button>
          <button type="button" data-mode="real" class="is-live" aria-pressed="false">REAL</button>
        </div>
        <span role="status"></span>
      </div>` : `<p>${msg.robot.notebook}</p>`}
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
  interaction.after(panel);
  const entry = panel.querySelector('.sim2real-entry'), expanded = panel.querySelector('.sim2real-expanded');
  const close = panel.querySelector('.sim2real-close');
  const form = panel.querySelector('form'), code = form.querySelector('#sim2real-code');
  const verifyView = panel.querySelector('.sim2real-verify'), verifyButton = verifyView.querySelector('button');
  const paths = panel.querySelector('.sim2real-paths'), pathList = panel.querySelector('.sim2real-path-list');
  const ethernet = panel.querySelector('.sim2real-title .sim2real-ethernet');
  const label = form.querySelector('label'), slots = [...code.parentElement.querySelectorAll('span')];
  const status = panel.querySelector('.sim2real-status strong'), errorLabel = panel.querySelector('.sim2real-error');
  const device = panel.querySelector('.sim2real-device'), link = panel.querySelector('.sim2real-link');
  const ip = form.querySelector('.sim2real-ip'), submit = form.querySelector('[type=submit]');
  const disconnect = panel.querySelector('.session-end');
  const mode = panel.querySelector('.sim2real-mode');
  const subtitle = panel.querySelector('.sim2real-subtitle div');
  if (mode) mode.onclick = (event) => {
    const button = event.target.closest('[data-mode]');
    if (button && !button.disabled) switchMode(button.dataset.mode === 'real');
  };
  function updateMode(session) {
    if (!mode) return;
    mode.hidden = !session;
    const title = session ? msg.robot.motionSession : msg.robot.connectRobot;
    panel.querySelector('.sim2real-title strong').textContent = title;
    panel.setAttribute('aria-label', title);
    const label = !session ? msg.robot.gateway : session.returning ? msg.robot.returning : session.real ? msg.robot.tracking : msg.robot.holding;
    subtitle.textContent = mode.querySelector('span').textContent = label;
    entry.setAttribute('aria-label', session ? msg.common.connected + ' · ' + label : msg.robot.connectRobot);
    for (const button of mode.querySelectorAll('button')) {
      button.disabled = !session || session.returning;
      button.setAttribute('aria-pressed', String((button.dataset.mode === 'real') === !!session?.real));
    }
  }
  let remote, manual = false, pending = false, disposed = false, approval, pathChoice, controlAllowed;
  const focusInput = () => (manual ? ip : code).focus({ preventScroll: true });
  const show = (value) => {
    const moveFocus = panel.contains(document.activeElement);
    panel.classList.toggle('is-expanded', value);
    entry.setAttribute('aria-expanded', String(value));
    entry.inert = value;
    close.inert = !value;
    expanded.inert = !value;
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
    pending = false;
    status.textContent = msg.robot.offline;
    device.textContent = '';
    ethernet.hidden = true;
    panel.classList.remove('is-connected', 'is-connecting');
    code.value = ''; showCode();
    renderForm();
    if (restoreFocus) focusInput();
    change(null, reason);
    if (reason?.message && reason.name !== 'AbortError') error(reason.message);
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
  function showCode() {
    const selected = Math.min(code.selectionStart, slots.length - 1);
    slots.forEach((slot, i) => {
      slot.textContent = code.value[i] || '';
      slot.classList.toggle('is-current', i === selected);
    });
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
  async function start(values) {
    if (pending || remote || disposed) return;
    const moveFocus = form.contains(document.activeElement);
    pending = true;
    error();
    panel.classList.add('is-connecting');
    status.textContent = msg.robot.connecting;
    renderForm();
    if (moveFocus) disconnect.focus({ preventScroll: true });
    const connection = openRobot({ onState: state, onControl: control, onClose: stop, motion });
    remote = connection;
    try {
      const model = prepare ? await prepare() : undefined;
      if (connection !== remote) return;
      const info = await connection.connect({ ...values, selectPath, verify: (value) => new Promise((resolve, reject) => {
        approval = { resolve, reject, value };
        verifyView.querySelector('strong').textContent = value;
        renderForm();
        if (document.activeElement === disconnect) verifyButton.focus({ preventScroll: true });
      }) });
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
    } catch (reason) {
      if (connection === remote) stop(reason);
    }
  }
  entry.onclick = () => show(true);
  close.onclick = () => show(false);
  verifyButton.onclick = () => {
    const task = approval;
    if (!task) return;
    approval = null;
    task.resolve(task.value);
    renderForm();
    disconnect.focus({ preventScroll: true });
  };
  code.oninput = () => {
    const clean = (value) => value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, slots.length);
    const caret = clean(code.value.slice(0, code.selectionStart)).length;
    code.value = clean(code.value);
    code.setSelectionRange(caret, caret);
    showCode();
    updateSubmit();
  };
  code.onfocus = code.onselect = code.onkeyup = showCode;
  code.onpointerdown = (event) => {
    event.preventDefault();
    focusInput();
    const slot = slots.findIndex((item) => event.clientX <= item.getBoundingClientRect().right);
    const index = Math.min(slot < 0 ? slots.length : slot, code.value.length);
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
    if (mode) mode.inert = true;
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
    finally { disconnect.disabled = false; if (mode) mode.inert = false; }
  }
  disconnect.onclick = disconnectRobot;
  showCode();
  return { updateMode, mount(anchor) { anchor.after(panel); }, detach() { panel.remove(); }, disconnect: disconnectRobot, dispose() {
    disposed = true;
    panel.remove();
    if (!disconnect.disabled) void disconnectRobot().catch(console.error);
  } };
}
