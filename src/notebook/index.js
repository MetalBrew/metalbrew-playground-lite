import { msg } from '../language.js';
import { Compartment } from '@codemirror/state';
import { createRobotPanel } from '../sim2real/panel.js';
import './style.css';
import { createPythonEditor, codeFoldButton, updateCodeFold } from '../python/editor.js';
import Play from '@icon-park/svg/es/icons/PlayOne';
import Download from '@icon-park/svg/es/icons/Download';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import Copy from '@icon-park/svg/es/icons/Copy';
import Info from '@icon-park/svg/es/icons/Info';
import Square from '@icon-park/svg/es/icons/Square';
import { renderGlyph as glyph } from '../lite-icons.js';
import { sceneIntroduction, resetSceneButton, copyText } from '../ui.js';
import { featureTags } from '../scene-features.js';
import { createNotebookFollow } from './follow.js';
import { environmentHighlight, notebookBackend, notebookCompletion, notebookDirectives } from './directives.js';
import { renderSourceForm } from './form.js';
import { notebookOutput, renderBundle, renderMarkdown, renderTextOutput, widgetViewMime } from './output.js';
import { createImagePreview } from './image-preview.js';
import { sceneCategory, sceneEntry, sceneNumber, catalog } from '../scenes/index.js';
export { createNotebookRuntime } from './runtime.js';

const widgetStateMime = 'application/vnd.jupyter.widget-state+json';
const escape = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sourceText = (source) => Array.isArray(source) ? source.join('') : source;
const button = (action, text, symbol, cls = '') => `<button type="button" class="${cls}" data-nb="${action}" aria-label="${text}" title="${text}">${glyph(symbol, action === 'run-cell' ? 19 : 18)}<span>${text}</span></button>`;

const environmentSource = `import os as _os

_metalbrew_backend = _os.environ.get("METALBREW_BACKEND", "sim")
if _metalbrew_backend not in ("sim", "real"):
    raise ValueError("METALBREW_BACKEND must be sim or real")
__SIM__ = _metalbrew_backend == "sim"
__REAL__ = _metalbrew_backend == "real"`;

const hasCellDirective = (cell, directive) => notebookDirectives(sourceText(cell.source)).settings.has(directive);

export function createNotebook({ page, stage, generation, resource, progress, onError, runtime, sim2real }) {
  const original = structuredClone(page.notebook);
  const environmentStyle = new Compartment();
  let backend = 'sim', switching, remote, latestRemote, robotPanel, remoteNotice = false, switchTimer;
  let workerRoute = 0, remotePort;
  function releaseRemote() {
    if (remote) void remote.connection.request('release').catch(() => {});
  }
  function remoteMessage(port, device, data) {
    if (remotePort !== port || remote !== device) return;
    if (data.type === 'remote-release') releaseRemote();
    else if (data.type === 'remote-fault') device.connection.close(new Error(data.error));
    else if (data.type === 'remote-command') {
      if (backend === 'real' && !switching && !document.hidden) device.connection.command(data.value);
    } else if (data.type === 'remote-request') {
      device.connection.request(data.op, data.args).then(
        (result) => {
          if (disposed || port !== remotePort) return;
          port.postMessage({ type: 'remote-result', request: data.request, result }, result?.jpeg ? [result.jpeg.buffer] : []);
        },
        (error) => { if (port === remotePort) port.postMessage({ type: 'remote-result', request: data.request, error: error.message }); },
      );
    }
  }
  function updateEnvironment() {
    if (!elements || !sim2real) return;
    const { detail, interaction } = elements, real = backend === 'real';
    detail.classList.toggle('is-real', real);
    visual?.setEnvironmentGhosted(real);
    const toggle = detail.querySelector('.notebook-environment');
    const notice = detail.querySelector('.notebook-real-notice');
    for (const button of toggle.querySelectorAll('button')) {
      const wantsReal = button.dataset.nb === 'real';
      button.disabled = !!switching || wantsReal && !remote;
      button.setAttribute('aria-pressed', String(real === wantsReal));
      button.classList.toggle('is-live', wantsReal && Boolean(remote));
    }
    notice.classList.toggle('is-visible', real && remoteNotice && !!remote);
    notice.inert = !(real && remoteNotice && remote);
    notice.querySelector('[data-real-id]').textContent = remote?.info.id || '';
    const reset = interaction.querySelector('.notebook-scene-reset');
    if (reset) reset.inert = real;
    if (real) { forceInput?.cancel(); stage?.setHandles(false); }
  }
  function setBackend(next, force = false) {
    if (disposed || !force && (next === (switching || backend) || next === 'real' && !remote)) return;
    switching = next;
    releaseRemote();
    remotePort?.close();
    remotePort = null;
    workerRoute++;
    if (busy) runtime.stop();
    clearTimeout(stopTimer);
    clearTimeout(switchTimer);
    follow?.cancel();
    resetWidgets();
    clearOutputs();
    loaded = false;
    if (busy) setBusy(false);
    setStatus(msg.notebook.switching);
    updateEnvironment();
    const message = { info: null, route: workerRoute };
    if (next === 'real') {
      const channel = new MessageChannel(), device = remote;
      remotePort = channel.port1;
      channel.port1.onmessage = ({ data }) => remoteMessage(channel.port1, device, data);
      message.info = device.info;
      message.state = latestRemote;
      message.port = channel.port2;
    }
    runtime.send('backend', message, message.port ? [message.port] : []);
    switchTimer = setTimeout(() => {
      if (!switching) return;
      remotePort?.close();
      remotePort = null;
      backend = 'sim'; switching = null;
      updateEnvironment();
      runtime.restart();
      setStatus(msg.notebook.restarting);
    }, 1500);
  }
  function syncRemote(value) {
    if (disposed) return;
    if (!value && (backend === 'real' || switching === 'real')) setBackend('sim', true);
    remote = value;
    if (!value) latestRemote = null;
    if (value && loaded) setBackend('real');
    else updateEnvironment();
  }
  function remoteState(value) {
    latestRemote = value;
    remotePort?.postMessage({ type: 'remote-state', state: value });
  }

  const forceConfig = original.metadata.metalbrew.force || { default: 1, min: .25, max: 4 };
  const hasSceneInputs = Boolean(stage && !sceneEntry(original.metadata.metalbrew.id).sim2real);
  const inputsReady = hasSceneInputs ? import('./inputs.js') : Promise.resolve(null);
  let inputsModule, widgetUI, imagePreview, outputQueue = Promise.resolve(), outputGeneration = 0;
  const clearOnOutput = new Set(), displayIds = new WeakMap();
  let forceStrength = forceConfig.default;
  let notebook = structuredClone(original), loaded = false, disposed = false, busy = false, stopTimer, resetPending = false;
  let initialFrame, latestFrame, visual, elements, forceInput = null, targetMatrix, inputEnabled = { ...original.metadata.metalbrew.inputs }, follow;
  const editors = new Map(), cellStates = new Map();
  const foldObserver = new ResizeObserver((entries) => { for (const { target } of entries) updateFold(target.closest('[data-cell]').dataset.cell); });
  let readyResolve, readyReject;
  const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  function resolveReady() {
    if (loaded && (latestMeta.mode === 'python' || latestFrame)) readyResolve({ frame: latestFrame || initialFrame, meta: latestMeta });
  }
  const send = (type, data = {}) => runtime.send(type, data);
  function updateFold(id) {
    const c = notebook.cells.find((item) => item.id === id);
    const row = elements?.detail.querySelector(`[data-cell="${id}"]`);
    const editor = editors.get(id);
    if (!row || !editor) return;
    updateCodeFold(row, editor, !!c.metadata?.metalbrew?.collapsed, '[data-nb="toggle-cell"]');
  }

  function resetWidgets() {
    outputGeneration++;
    clearOnOutput.clear();
    widgetUI?.dispose();
    widgetUI = undefined;
  }
  function setBusy(value) {
    busy = value;
    if (!elements) return;
    elements.detail.classList.toggle('is-running', value);
    const running = elements.detail.querySelector('.notebook-running');
    running.setAttribute('aria-hidden', String(!value)); running.inert = !value;
    elements.detail.querySelectorAll('[data-nb="run-all"],[data-nb="download"],[data-nb="reset"]').forEach((el) => { el.inert = value; el.setAttribute('aria-hidden', String(value)); });
    elements.detail.querySelectorAll('[data-nb="run-all"],[data-nb="run-cell"]').forEach((el) => { el.disabled = value || !loaded; });
    elements.detail.querySelectorAll('.cell-output').forEach((el) => { el.inert = value; });
    elements.detail.querySelector('[data-nb="reset"]').disabled = value;
    setStatus(value ? msg.notebook.runningPython : '');
  }
  function setCellState(id, state) {
    const row = elements?.detail.querySelector(`[data-cell="${id}"]`);
    if (!row) return;
    const previous = cellStates.get(id);
    clearTimeout(previous?.timer);
    const status = { state, started: state === 'running' ? performance.now() : previous?.started };
    cellStates.set(id, status);
    const control = row.querySelector(':scope > header .cell-action:is([data-nb="run-cell"],[data-nb="stop"])');
    const running = state === 'running';
    if (running) row.querySelector('.cell-parameter-notice').inert = true;
    control.dataset.nb = running ? 'stop' : 'run-cell';
    control.innerHTML = `${glyph(running ? Square : Play, running ? 14 : 19)}<span>${running ? msg.notebook.stopExecution : msg.notebook.runCell}</span>`;
    control.setAttribute('aria-label', running ? msg.notebook.stopCell : msg.notebook.runCell);
    control.title = running ? msg.notebook.stopCell : msg.notebook.runCell;
    control.disabled = !running && busy;
    const display = () => {
      row.dataset.state = state;
      row.querySelector('.cell-state').textContent = ({ running: msg.notebook.running, done: msg.common.done, stopped: msg.common.stopped, error: msg.notebook.error })[state];
    };
    const remaining = previous?.state === 'running' ? 450 - (performance.now() - previous.started) : 0;
    if (!running && remaining > 0) status.timer = setTimeout(display, remaining);
    else display();
  }
  function finishCells(state) {
    for (const [id, status] of cellStates) if (status.state === 'running') setCellState(id, state);
  }
  function setStatus(text) {
    if (!elements) return;
    elements.detail.querySelector('.notebook-status').textContent = text;
    if (busy && text) elements.detail.querySelector('.notebook-running-label').textContent = text;
  }
  function startRuntime() {
    loaded = false;
    runtime.connect(generation, { message(data) {
      if (disposed || data.id !== generation) return;
      if (data.type === 'download') resource(data);
      else if (data.type === 'progress') progress(data.step, data.status);
      else if (data.type === 'backend-ready') {
        if (data.route !== workerRoute || data.backend !== switching) return;
        clearTimeout(switchTimer);
        backend = switching; switching = null; loaded = true;
        remoteNotice = backend === 'real';
        for (const editor of editors.values()) editor.dispatch({ effects: environmentStyle.reconfigure(notebookBackend.of(backend)) });
        setBusy(false); updateEnvironment();
        if (backend === 'sim') { send('activate'); updateInputs(); }
      } else if (data.type === 'snapshot') {
        initialFrame ??= data;
        latestFrame = data;
        resolveReady();
        if (visual) { visual.update(data); forceInput?.update(); stage?.update(); }
        elements?.ui.observeSimulation(data.status);
      } else if (data.type === 'loaded') {
        loaded = true; latestMeta = data.meta;
        if (remote && !switching) { setBackend('real', true); return; }
        if (elements) {
          send('activate');
          if (resetPending) send('reset');
          else { setBusy(false); runStartupCells(); }
        }
        resolveReady();
      } else if (data.type === 'cell') {
        const c = notebook.cells.find((c) => c.id === data.cell);
        if (c && data.state === 'running' && data.count != null) c.execution_count = data.count;
        const row = elements?.detail.querySelector(`[data-cell="${data.cell}"]`);
        if (data.state === 'running') { setBusy(true); follow?.visit(row); }
        if (row) setCellState(data.cell, data.state);
      } else if (data.type === 'camera') {
        const photo = data.cameras ? stage.captureCamera.jpeg(data.cameras) : stage.captureCamera(data.camera);
        photo.then((frame) => send('camera-result', { request: data.request, frame }), (error) => send('camera-result', { request: data.request, error: error.message }));
      } else if (data.type === 'kernel' || data.type === 'comm-done') {
        queueOutput(data);
      } else if (data.type === 'scene-reset') {
        clearTimeout(stopTimer); targetMatrix = null; updateInputs(); setStatus(msg.notebook.reset);
      } else if (data.type === 'reset') {
        resetPending = false; setBusy(false); runStartupCells();
      } else if (data.type === 'output') {
        queueOutput({ cell: data.cell, kind: 'stream', content: { name: data.name, text: data.text } });
      } else if (data.type === 'finished') {
        clearTimeout(stopTimer);
        const version = outputGeneration;
        void outputQueue.then(() => {
          if (disposed || version !== outputGeneration) return;
          if (data.stopped) follow?.cancel(); else follow?.finish();
          if (switching) return;
          setBusy(false); finishCells(data.stopped ? 'stopped' : data.success ? 'done' : 'error');
          setStatus(data.stopped ? msg.notebook.edited : data.success ? msg.notebook.finished : msg.notebook.failed);
          forceInput?.cancel();
        });
      } else if (data.type === 'error') {
        follow?.finish();
        clearTimeout(stopTimer); setBusy(false); finishCells('error');
        if (!loaded) { readyReject(new Error(data.message)); if (elements) setStatus(msg.notebook.startupFailed); }
        else { setStatus(msg.notebook.runtimeError); onError(data.message); }
      }
    }, error(event) { follow?.finish(); const error = new Error(event.message || msg.notebook.pythonFailed); if (!loaded) readyReject(error); setBusy(false); finishCells('error'); onError(error.message); } }, page.pythonModules || {});
  }
  const findOutput = (id) => elements?.detail.querySelector(`[data-cell="${id}"] .cell-result`);
  function clearCell(c) {
    c.outputs = [];
    clearOnOutput.delete(c.id);
    const output = findOutput(c.id);
    if (!output) return;
    widgetUI?.release(output);
    output.replaceChildren();
    output.hidden = true;
  }
  function clearOutputs() {
    for (const status of cellStates.values()) clearTimeout(status.timer);
    cellStates.clear();
    for (const c of notebook.cells) if (c.cell_type === 'code') { clearCell(c); c.execution_count = null; }
    elements?.detail.querySelectorAll('[data-cell]').forEach((el) => { delete el.dataset.state; el.querySelector('.cell-state').textContent = ''; });
  }
  function queueOutput(data) {
    const version = outputGeneration;
    outputQueue = outputQueue.then(async () => {
      if (disposed || version !== outputGeneration) return;
      if (data.type === 'comm-done') { widgetUI?.acknowledge(data.request); return; }
      if (data.kind.startsWith('comm_')) {
        if (!widgetUI && data.kind === 'comm_open' && data.content.target_name === 'jupyter.widget') {
          const { createWidgets } = await import('./widgets.js');
          if (disposed || version !== outputGeneration) return;
          widgetUI = createWidgets(send);
        }
        await widgetUI?.receive(data);
        return;
      }
      if (!await widgetUI?.capture(data) && version === outputGeneration && !disposed) appendOutput(data);
    }).catch((error) => {
      if (version === outputGeneration && !disposed) {
        appendOutput({ cell: data.cell, kind: 'stream', content: { name: 'stderr', text: `${error.message}\n` } });
      }
    });
  }
  function outputBlock(item) {
    if (!item.data) return renderTextOutput(item);
    return item.data[widgetViewMime] && widgetUI ? widgetUI.render(item.data[widgetViewMime], item.data) : renderBundle(item.data);
  }
  function appendOutput(data) {
    const c = notebook.cells.find((cell) => cell.id === data.cell);
    const output = findOutput(data.cell);
    if (!c || !output) return;
    if (data.kind === 'clear_output') {
      if (data.content.wait) clearOnOutput.add(c.id); else clearCell(c);
      return;
    }
    if (clearOnOutput.has(c.id)) clearCell(c);
    const item = notebookOutput(data);
    if (!item) return;
    const id = data.content.transient?.display_id;
    if (id) displayIds.set(item, id);
    if (data.kind === 'update_display_data') {
      if (!id) return;
      for (const cell of notebook.cells) {
        const items = cell.outputs || [], area = findOutput(cell.id);
        for (let i = 0; i < items.length; i++) if (displayIds.get(items[i]) === id) {
          const replacement = items[i].output_type === 'execute_result' ? { ...items[i], data: item.data, metadata: item.metadata } : item;
          displayIds.set(replacement, id);
          items[i] = replacement;
          const previous = area?.children[i];
          if (previous) { widgetUI?.release(previous); previous.replaceWith(outputBlock(replacement)); }
        }
      }
      return;
    }
    const last = c.outputs.at(-1);
    if (item.output_type === 'stream' && last?.output_type === 'stream' && last.name === item.name) {
      last.text = (last.text + item.text).slice(-24000);
      output.lastElementChild.replaceWith(outputBlock(last));
    } else {
      if (item.output_type === 'stream') item.text = item.text.slice(-24000);
      c.outputs.push(item);
      output.append(outputBlock(item));
    }
    while (c.outputs.length > 100) {
      c.outputs.shift();
      widgetUI?.release(output.firstElementChild);
      output.firstElementChild.remove();
    }
    output.hidden = false;
    if (item.output_type === 'stream') output.parentElement.scrollTop = output.parentElement.scrollHeight;
  }
  function runStartupCells() {
    run(notebook.cells.filter((c) => c.cell_type === 'code' && hasCellDirective(c, 'run_on_startup')));
  }
  function runAll() {
    const code = notebook.cells.filter((c) => c.cell_type === 'code');
    const cells = code.filter((c) => !hasCellDirective(c, 'skip_run_all'));
    run(cells, { batch: true, restart: cells.length === code.length });
  }
  function stop({ release = true } = {}) {
    follow?.cancel();
    if (!busy) return;
    if (release) releaseRemote();
    runtime.stop();
    setStatus(msg.common.stopping);
    forceInput?.cancel();
    clearTimeout(stopTimer);
    stopTimer = setTimeout(() => {
      setBusy(false); finishCells('stopped'); resetWidgets(); loaded = false; setBusy(false); runtime.restart();
      setStatus(msg.notebook.restarting);
    }, 800);
  }
  function run(cells, { batch = false, restart = false } = {}) {
    if (!cells.length || switching) return;
    if (!loaded) { setStatus(msg.notebook.preparing); return; }
    if (busy) return;
    follow?.cancel();
    if (restart) { clearOutputs(); resetWidgets(); }
    else for (const c of cells) clearCell(c);
    setBusy(true);
    if (batch) follow?.start();
    send('run', { cells: cells.map((c) => ({ id: c.id, source: sourceText(c.source) })), restart });
  }
  function mount({ interaction, detail, ui }) {
    elements = { interaction, detail, ui };
    ui.configureSimulation(latestMeta.simulation);
    if (latestFrame) ui.observeSimulation(latestFrame.status);
    interaction.classList.add('notebook-intro'); detail.classList.add('notebook-window');
    const info = notebook.metadata.metalbrew;
    const category = catalog[sceneCategory(info.id)];
    const entry = sceneEntry(info.id);
    interaction.innerHTML = `<div class="breadcrumb">${escape(category.title)} <span>›</span> ${sceneNumber(entry)} ${escape(info.title)}</div>${sceneIntroduction(renderMarkdown(page.intro), 'notebook-introduction')}${featureTags(entry)}<div class="notebook-inputs">${(hasSceneInputs ? [
      ...(latestMeta.mode === 'dynamics' ? [['external_force', msg.notebook.dragForce, msg.notebook.dragHint]] : []),
      ['tcp_target', msg.notebook.handles, msg.notebook.targetHint],
    ] : []).map(([key, title, description]) => `<div class="notebook-input-group"><label class="notebook-input"><span><strong>${title}</strong><small>${description}</small></span><input type="checkbox" role="switch" data-input="${key}" ${inputEnabled[key] ? 'checked' : ''} aria-label="${title}"></label>${key === 'external_force' ? `<label class="notebook-force" ${inputEnabled.external_force ? '' : 'hidden'}><span>${msg.notebook.strength} <output>${forceStrength.toFixed(2)}×</output></span><input type="range" class="range-detents" data-force min="${forceConfig.min}" max="${forceConfig.max}" step="0.01" value="${forceStrength}" aria-label="${msg.notebook.strength}" title="${msg.notebook.defaultScale(forceConfig.default.toFixed(2))}" style="--range-default:calc(9px + (100% - 18px) * ${(forceConfig.default - forceConfig.min) / (forceConfig.max - forceConfig.min)})"></label>` : ''}</div>`).join('')}</div>${stage ? `<div class="notebook-scene-reset"><div>${resetSceneButton()}</div></div>` : ''}`;
    const modeToggle = sim2real ? `<div class="notebook-environment" role="group" aria-label="${msg.notebook.runtime}"><button type="button" data-nb="sim" aria-pressed="true">SIM</button><button type="button" data-nb="real" aria-pressed="false" disabled>REAL</button></div>` : '';
    const realNotice = sim2real ? `<div class="notebook-real-notice" inert><div><div><span class="icon">${glyph(Info, 17)}</span><span>${msg.notebook.confirmPrefix} <strong data-real-id></strong> ${msg.notebook.confirmSuffix}</span><button type="button" data-nb="dismiss-real">OK</button></div></div></div>` : '';
    const parameterNotice = `<div class="cell-parameter-notice" inert><div><div class="cell-parameter-notice-body">
      <span class="icon" aria-hidden="true">${glyph(Info, 17)}</span><span role="status">${msg.notebook.changed}</span>
      <button type="button" data-nb="run-cell">${msg.notebook.rerun}</button>
    </div></div></div>`;
    detail.innerHTML = `<header class="notebook-toolbar"><div class="notebook-window-actions"><div class="notebook-execution">${button('run-all', msg.notebook.runAll, Play, 'notebook-traffic green')}<div class="notebook-running" aria-hidden="true" inert><span class="notebook-running-label">${msg.notebook.runningPython}</span><button type="button" data-nb="stop" class="danger-action" aria-label="${msg.notebook.stopExecution}">${Square({ theme: 'filled', size: 14, fill: 'currentColor' })}<span>${msg.notebook.stop}</span></button></div></div>${button('download', msg.notebook.download, Download, 'notebook-traffic yellow')}${button('reset', msg.notebook.restore, Refresh, 'notebook-traffic red')}</div><strong>Notebook</strong>${modeToggle}</header>${realNotice}<div class="notebook-status" role="status"></div><div class="notebook-document">${notebook.cells.map((c) => c.cell_type === 'markdown' ? `<article class="notebook-markdown">${renderMarkdown(sourceText(c.source))}</article>` : `<section class="notebook-cell" data-cell="${c.id}"><header><span class="cell-heading">${codeFoldButton(false, 'data-nb="toggle-cell"', `source-${c.id}`)}<strong>Python</strong><span class="cell-label" hidden></span> <small class="cell-state"></small></span><div>${button('run-cell', msg.notebook.runCell, Play, 'cell-action')}${button('copy-cell', msg.notebook.copy, Copy, 'cell-action')}</div></header><div class="cell-source" id="source-${c.id}"><div class="cell-editor"></div>${codeFoldButton(true, 'data-nb="toggle-cell"', `source-${c.id}`)}</div><div class="cell-output" aria-label="${msg.notebook.output}">${parameterNotice}<div class="notebook-form" hidden></div><div class="cell-result" hidden></div></div></section>`).join('')}</div>`;
    for (const c of notebook.cells) {
      if (c.cell_type !== 'code') continue;
      const row = detail.querySelector(`[data-cell="${c.id}"]`);
      const form = row.querySelector('.notebook-form');
      const notice = row.querySelector('.cell-parameter-notice');
      const markParamsModified = () => { notice.inert = false; };
      const updateForm = () => {
        const directives = notebookDirectives(sourceText(c.source));
        const title = row.querySelector('.cell-label');
        title.textContent = directives.title;
        title.hidden = !directives.title;
        renderSourceForm(form, editor, directives, renderMarkdown, markParamsModified);
      };
      const editor = createPythonEditor({
        parent: row.querySelector('.cell-editor'), source: sourceText(c.source), label: msg.notebook.code(info.title),
        extensions: [notebookCompletion, environmentStyle.of(notebookBackend.of(backend)), environmentHighlight()],
        change(value) { c.source = value; updateForm(); },
        measure() { if (!disposed) updateFold(c.id); },
      });
      updateForm();
      editors.set(c.id, editor);
      foldObserver.observe(editor.dom);
      updateFold(c.id);
    }
    follow = createNotebookFollow(interaction.parentElement, detail.querySelector('.notebook-toolbar'));
    detail.onclick = async (event) => {
      const action = event.target.closest('[data-nb]')?.dataset.nb;
      if (!action) return;
      const id = event.target.closest('[data-cell]')?.dataset.cell;
      if (action === 'sim' || action === 'real') setBackend(action);
      else if (action === 'dismiss-real') { remoteNotice = false; updateEnvironment(); }
      else if (action === 'run-all') runAll();
      else if (action === 'stop') stop();
      else if (action === 'run-cell') run([notebook.cells.find((c) => c.id === id)]);
      else if (action === 'toggle-cell') {
        const c = notebook.cells.find((item) => item.id === id);
        c.metadata ??= {}; c.metadata.metalbrew ??= {};
        c.metadata.metalbrew.collapsed = !c.metadata.metalbrew.collapsed;
        updateFold(id);
      } else if (action === 'copy-cell') {
        const text = editors.get(id).state.doc.toString();
        try { await copyText(text); ui.toast(msg.notebook.copied); } catch { ui.toast(msg.notebook.copyFailed); }
      } else if (action === 'download') {
        const exported = structuredClone(notebook);
        exported.metadata.kernelspec ??= { display_name: 'Python 3', language: 'python', name: 'python3' };
        if (exported.cells.some((c) => c.cell_type === 'code' && /\b__(?:SIM|REAL)__\b/.test(sourceText(c.source)))) {
          exported.cells.unshift({ cell_type: 'code', id: 'metalbrew-execution-environment', metadata: {}, outputs: [], execution_count: null, source: environmentSource });
        }
        const widgets = await widgetUI?.get_state({ drop_defaults: true }).catch(() => undefined);
        if (widgets && Object.keys(widgets.state).length) exported.metadata.widgets = { [widgetStateMime]: widgets };
        for (const c of exported.cells) for (const item of c.outputs || []) {
          const id = item.data?.[widgetViewMime]?.model_id;
          if (id && !Object.hasOwn(widgets?.state || {}, id)) delete item.data[widgetViewMime];
        }
        const blob = new Blob([JSON.stringify(exported, null, 2)], { type: 'application/x-ipynb+json' });
        const url = URL.createObjectURL(blob), link = document.createElement('a');
        link.href = url; link.download = `${info.id}.ipynb`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else if (action === 'reset' && !busy) {
        follow.cancel();
        detail.querySelectorAll('.cell-parameter-notice:not([inert])').forEach((notice) => { notice.inert = true; });
        for (const c of notebook.cells) if (c.cell_type === 'code') { const saved = original.cells.find((x) => x.id === c.id); c.source = structuredClone(saved.source); c.metadata = structuredClone(saved.metadata || {}); }
        clearOutputs(); resetWidgets(); resetPending = true; setBusy(true); send('reset'); targetMatrix = null;
        for (const c of notebook.cells) if (c.cell_type === 'code') { const editor = editors.get(c.id); editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: sourceText(c.source) } }); updateFold(c.id); }
        ui.toast(msg.notebook.restored);
      }
    };
    imagePreview = createImagePreview(detail, () => follow.cancel());
    interaction.oninput = ({ target }) => {
      if (!target.hasAttribute('data-force')) return;
      let value = Number(target.value);
      if (Math.abs(value - forceConfig.default) < 0.035) value = forceConfig.default;
      forceStrength = value; target.value = value;
      target.setAttribute('aria-valuetext', msg.notebook.scale(value.toFixed(2)));
      interaction.querySelector('.notebook-force output').textContent = `${value.toFixed(2)}×`;
      if (forceInput) forceInput.strength = value;
    };
    interaction.onchange = ({ target }) => {
      if (!target.dataset.input) return;
      inputEnabled[target.dataset.input] = target.checked;
      updateInputs();
    };
    if (hasSceneInputs && latestMeta.mode === 'dynamics') forceInput = inputsModule.createForceInput(stage, () => visual, (value) => send('drag', { value }));
    if (sim2real) {
      robotPanel = createRobotPanel({
        interaction, change: syncRemote, state: remoteState,
        beforeDisconnect: () => { if (backend === 'real') stop({ release: false }); },
        control: (event) => remotePort?.postMessage({ type: 'remote-control', event }),
      });
      document.addEventListener('visibilitychange', visibility);
      updateEnvironment();
    }
    setBusy(false);
  }
  function visibility() {
    if (document.hidden && backend === 'real' && busy) stop();
  }
  function updateInputs() {
    if (!hasSceneInputs || backend === 'real') return;
    if (forceInput) {
      forceInput.enabled = inputEnabled.external_force;
      forceInput.strength = forceStrength;
      elements.interaction.querySelector('.notebook-force').hidden = !inputEnabled.external_force;
      if (!inputEnabled.external_force) forceInput.cancel();
    }
    const p = latestFrame;
    if (!p) return;
    const targetPose = targetMatrix ??= inputsModule.initialTarget(latestMeta, latestFrame);
    stage.setHandles(inputEnabled.tcp_target, [null, targetPose], (side, pose) => {
      if (side !== 1) return;
      targetMatrix = pose;
      const values = [pose[0][3], pose[1][3], pose[2][3], ...pose.slice(0, 3).flatMap((row) => row.slice(0, 3))];
      send('target', { pose: values });
    }, [false, true]);
  }
  let latestMeta;
  startRuntime();
  return { ready: Promise.all([ready, inputsReady]).then(([value, module]) => { latestMeta = value.meta; inputsModule = module; return value; }), mount, resetScene() { if (backend === 'real' || switching) return; stop(); targetMatrix = null; send('reset-scene'); }, enableInputs() { updateInputs(); send('activate'); runStartupCells(); }, attach(model) { visual = model; visual.update(latestFrame); visual.setEnvironmentGhosted(backend === 'real'); }, dispose({ preserveUI = false } = {}) {
    follow?.dispose(); foldObserver.disconnect();
    disposed = true; remotePort?.close(); remotePort = null; clearTimeout(switchTimer); document.removeEventListener('visibilitychange', visibility); robotPanel?.dispose(); readyReject(new DOMException(msg.loading.changed, 'AbortError')); clearTimeout(stopTimer); runtime.disconnect(generation);
    for (const status of cellStates.values()) clearTimeout(status.timer);
    cellStates.clear();
    resetWidgets();
    imagePreview?.dispose();
    forceInput?.dispose(); stage?.setHandles(false); visual?.setEnvironmentGhosted(false);
    const releaseUI = () => {
      for (const editor of editors.values()) editor.destroy();
      editors.clear();
      if (elements) elements.interaction.oninput = elements.interaction.onchange = elements.detail.onclick = null;
    };
    if (preserveUI) return releaseUI;
    releaseUI();
  } };
}
