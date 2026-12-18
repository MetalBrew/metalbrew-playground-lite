import { sceneManifest, prepareScene, templateFor } from '../create/scene.js';
import { renderEnvironment } from './environment-view.js';
import { createPermission } from '../create/permission.js';
import { createTopbar } from '../create/topbar.js';
import { createSidebar } from '../create/sidebar.js';
import { createForceInput } from '../teleop/force-input.js';
import { ask } from '../create/dialog.js';
import { createProject } from '../create/project.js';
import { documentSource, downloadWorkspace, isNotebook, parseDocument, sourceText } from '../create/workspace.js';
import { createExecution } from '../create/session.js';
import { searchKeymap } from '@codemirror/search';
import { keymap } from '@codemirror/view';
import { locale, msg } from '../locales/index.js';
import { Compartment, Prec } from '@codemirror/state';
import { remoteCameraMounts } from '../sim2real/camera-preview.js';
import { createRobotPanel } from '../sim2real/panel.js';
import './style.css';
import { createPythonEditor, codeFoldButton, updateCodeFold } from '../python/editor.js';
import Play from '@icon-park/svg/es/icons/PlayOne';
import Download from '@icon-park/svg/es/icons/Download';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import Copy from '@icon-park/svg/es/icons/Copy';
import Info from '@icon-park/svg/es/icons/Info';
import Square from '@icon-park/svg/es/icons/Square';
import { renderGlyph as glyph } from '../ui/lite-icons.js';
import { sceneIntroduction, updateIntroduction, copyText } from '../ui/scene-controls.js';
import { createNotebookFollow } from './follow.js';
import { environmentHighlight, notebookBackend, notebookCompletion, notebookDirectives } from './directives.js';
import { renderSourceForm } from './form.js';
import { notebookOutput, renderBundle, renderMarkdown, renderTextOutput, widgetViewMime } from './output.js';
import { createImagePreview } from './image-preview.js';
import { sceneEntry } from '../scenes/index.js';
export { createNotebookRuntime } from './runtime.js';

const button = (action, text, symbol, cls = '') => `<button type="button" class="${cls}" data-nb="${action}" aria-label="${text}" title="${text}">${glyph(symbol, action === 'run-cell' ? 19 : 18)}<span>${text}</span></button>`;

const widgetStateMime = 'application/vnd.jupyter.widget-state+json';

const environmentSource = `import os as _os

_metalbrew_backend = _os.environ.get("METALBREW_BACKEND", "sim")
if _metalbrew_backend not in ("sim", "real"):
    raise ValueError("METALBREW_BACKEND must be sim or real")
__SIM__ = _metalbrew_backend == "sim"
__REAL__ = _metalbrew_backend == "real"`;

const hasCellDirective = (cell, directive) => notebookDirectives(sourceText(cell.source)).settings.has(directive);

export function createNotebook({ page, stage, generation, resource, progress, onError, runtime, sim2real, wristCameras }) {
  const project = createProject(page), original = page.notebook;
  // Keep live outputs per document. Cell ids are only unique within one file.
  const books = new Map();
  function readBook(path) {
    if (!path) return { metadata: {}, cells: [] };
    if (!books.has(path)) books.set(path, parseDocument(project.files.get(path)));
    return books.get(path);
  }
  let notebook = readBook(project.book), executing;
  let resetting = false, topbar;
  const execution = createExecution(project, onError);
  const folds = new Map();
  let create, applying = false;
  const { send } = runtime;
  const environmentStyle = new Compartment();
  let backend = 'sim', switching, remote, latestRemote, robotPanel, remoteNotice = false;
  let workerRoute = 0, remotePort;
  const permission = createPermission((device, source, request, signal) =>
    ask(msg.createMode.approveReal, device + ' · ' + request.op + ' · ' + msg.createMode.realImpact,
      msg.createMode.allowOnce, { signal, source }), () => stop());
  let lease, acquiring;
  function releaseRemote() {
    if (!lease) return;
    const { device } = lease;
    lease = null;
    device.connection.request('release').catch(console.error);
  }
  async function remoteMessage(port, device, data) {
    if (remotePort !== port || remote !== device) return;
    if (data.type === 'remote-release') {
      if (lease?.device === device && lease.id === data.lease) releaseRemote();
    } else if (data.type === 'remote-fault') device.connection.close(new Error(data.error));
    else if (data.type === 'remote-command') {
      if (backend === 'real' && !switching && !document.hidden && permission.allowed(device)
          && lease?.device === device && lease.id === data.value.lease) device.connection.command(data.value);
    } else if (data.type === 'remote-request') {
      const control = data.op !== 'camera';
      const current = () => !disposed && remotePort === port && remote === device;
      let attempt;
      try {
        if (control) {
          if (!['acquire', 'acquire-joints', 'acquire-hand'].includes(data.op) ||
              !await permission.acquire(device, data) || !current() || !permission.allowed(device) ||
              document.hidden || lease || acquiring) throw Error('REAL control not authorized');
          attempt = acquiring = permission.signal;
        }
        const result = await device.connection.request(data.op, data.args);
        if (control) {
          if (!result?.lease) throw Error('Missing REAL lease');
          lease = { device, id: result.lease };
          if (attempt.aborted || !current() || document.hidden) {
            releaseRemote();
            throw Error('REAL control interrupted');
          }
        }
        if (current()) port.postMessage({ type: 'remote-result', request: data.request, result }, result?.jpeg ? [result.jpeg.buffer] : []);
      } catch (error) {
        if (current()) port.postMessage({ type: 'remote-result', request: data.request, error: error.message });
      } finally {
        if (attempt) acquiring = null;
      }
    }
  }
  function updateEnvironment() {
    if (!elements || !sim2real) return;
    const { detail } = elements, real = backend === 'real' && !!remote;
    detail.classList.toggle('is-real', real);
    visual?.setEnvironmentGhosted(real);
    const notice = detail.querySelector('.notebook-real-notice');
    robotPanel?.updateMode(remote && { real, switching });
    notice.classList.toggle('is-visible', real && remoteNotice && !!remote);
    notice.inert = !(real && remoteNotice && remote);
    notice.querySelector('[data-real-id]').textContent = remote?.info.id || '';
    topbar.environment(real ? remote.info : null);
    topbar.reset.disabled = !canControl();
    updateInputs();
  }
  function setBackend(next, force = false) {
    if (disposed || !force && (next === (switching || backend) || next === 'real' && !remote)) return;
    if (backend === 'real' || switching === 'real') permission.revoke();
    permission.end();
    switching = next;
    resetting = false;
    execution.finish(false, 'Backend changed to ' + next);
    create?.backend('…');
    if (remotePort) releaseRemote();
    remotePort?.close();
    remotePort = null;
    workerRoute++;
    if (busy) runtime.stop();
    clearTimeout(stopTimer);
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
    send('backend', message, message.port ? [message.port] : []);
  }
  function syncRemote(value) {
    if (disposed) return;
    if (!value && (backend === 'real' || switching === 'real')) setBackend('sim', true);
    if (!value && remote) permission.revoke();
    remote = value;
    if (latestMeta.cameraMounts) {
      wristCameras.setScene(value ? remoteCameraMounts(value, elements.ui.toast) : latestMeta.cameraMounts, topbar.cameraMenu);
    }
    if (!value) latestRemote = null;
    if (value && loaded) setBackend('real');
    else updateEnvironment();
  }
  function remoteState(value) {
    latestRemote = value;
    remotePort?.postMessage({ type: 'remote-state', state: value });
  }

  const forceConfig = original.metadata.metalbrew.force || { default: 1, min: .25, max: 4 };
  const entry = sceneEntry(original.metadata.metalbrew.id);
  let widgetUI, imagePreview, outputQueue = Promise.resolve(), outputGeneration = 0;
  const clearOnOutput = new Set(), displayIds = new WeakMap();
  let forceStrength = forceConfig.default;
  let loaded = false, disposed = false, busy = false, stopTimer, resetPending = false;
  let latestFrame, latestMeta, visual, elements, forceInput, follow;
  let dragEnabled = original.metadata.metalbrew.inputs?.external_force ?? true;
  const cellsById = new Map(notebook.cells.map((cell) => [cell.id, cell]));
  const editors = new Map(), cellStates = new Map();
  const foldObserver = new ResizeObserver((entries) => { for (const { target } of entries) updateFold(target.closest('[data-cell]').dataset.cell); });
  let readyResolve, readyReject;
  const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  function resolveReady() {
    if (loaded && latestFrame) readyResolve({ frame: latestFrame, meta: latestMeta });
  }

  function updateFold(id) {
    const c = cellsById.get(id);
    const row = elements?.detail.querySelector(`[data-cell="${id}"]`);
    const editor = editors.get(id);
    if (!row || !editor) return;
    updateCodeFold(row, editor, folds.get(id) ?? !!c.metadata?.metalbrew?.collapsed, '[data-nb="toggle-cell"]');
  }

  function resetWidgets() {
    outputGeneration++;
    clearOnOutput.clear();
    widgetUI?.dispose();
    widgetUI = undefined;
  }
  function setBusy(value) {
    busy = value;
    if (!value) executing = undefined;
    if (!elements) return;
    elements.detail.classList.toggle('is-running', value);
    const running = elements.detail.querySelector('.notebook-running');
    running.setAttribute('aria-hidden', String(!value)); running.inert = !value;
    elements.detail.querySelectorAll('[data-nb="run-all"],[data-nb="download"],[data-nb="reset"]').forEach((el) => { el.inert = value; el.setAttribute('aria-hidden', String(value)); });
    elements.detail.querySelectorAll('[data-nb="run-all"],[data-nb="run-cell"]').forEach((el) => { el.disabled = value || !loaded; });
    elements.detail.querySelectorAll('.cell-output').forEach((el) => { el.inert = value; });
    elements.detail.querySelector('[data-nb="reset"]').disabled = value;
    create?.sync();
    topbar.reset.disabled = !canControl();
    updateInputs();
    setStatus(value ? msg.notebook.runningPython : '');
  }
  function setCellState(id, state, count) {
    const row = elements?.detail.querySelector(`[data-cell="${id}"]`);
    if (!row) return;
    const previous = cellStates.get(id);
    clearTimeout(previous?.timer);
    const status = { state, started: state === 'running' ? performance.now() : previous?.started };
    cellStates.set(id, status);
    const control = row.querySelector(':scope > header .cell-action:is([data-nb="run-cell"],[data-nb="stop"])');
    const running = state === 'running';
    if (running) {
      cellsById.get(id).execution_count = count;
      follow?.visit(row);
      row.querySelector('.cell-parameter-notice').inert = true;
    }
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
  let custom, serial = 0;
  const pending = new Map();
  function lab(input) {
    if (!canControl()) throw Error('Requires idle SIM');
    return sendLab(input);
  }
  function sendLab(input) {
    const request = ++serial;
    return new Promise((resolve, reject) => {
      pending.set(request, { resolve, reject });
      send('lab', { request, input });
    });
  }
  function clearLab(reason) {
    custom?.dispose(); custom = null;
    for (const task of pending.values()) task.reject(Error(reason));
    pending.clear();
  }
  function runtimeError(error) {
    clearLab(error.message);
    const message = error.message || msg.notebook.pythonFailed;
    resetting = false;
    permission.end();
    releaseRemote();
    execution.finish(false, message);
    follow?.finish();
    clearTimeout(stopTimer); setBusy(false); finishCells('error');
    if (!elements) return readyReject(new Error(message));
    setStatus(loaded ? msg.notebook.runtimeError : msg.notebook.startupFailed);
    onError(message);
  }
  runtime.connect(generation, {
    error: runtimeError,
    message(data) {
      if (data.type === 'lab-result') {
        const task = pending.get(data.request);
        pending.delete(data.request);
        if (data.error) task?.reject(Error(data.error)); else task?.resolve(data.value);
      } else if (data.type === 'lab-model') {
        forceInput?.cancel();
        latestMeta = data.meta;
        custom?.dispose();
        custom = data.render && visual ? renderEnvironment(visual.scene, data.render) : null;
      } else if (data.type === 'download') resource(data);
      else if (data.type === 'progress') progress(data.step, data.status);
      else if (data.type === 'backend-ready') {
        if (data.route !== workerRoute || data.backend !== switching) return;
        backend = switching; switching = null; loaded = true;
        create?.backend(backend);
        remoteNotice = backend === 'real';
        for (const editor of editors.values()) editor.dispatch({ effects: environmentStyle.reconfigure(notebookBackend.of(backend)) });
        setBusy(false); updateEnvironment();
        if (backend === 'sim') startScene();
      } else if (data.type === 'snapshot') {
        const first = !latestFrame;
        latestFrame = data;
        if (first) resolveReady();
        if (visual) { visual.update(data); custom?.update(data.poses); forceInput?.update(); stage?.update(); }
        if (elements) topbar.frame(data.status, elements.ui.observeSimulation(data.status));
      } else if (data.type === 'loaded') {
        clearLab('Runtime reloaded');
        loaded = true; latestMeta = data.meta;
        // Keep the selected backend when a paired SIM session restarts.
        if (remote && backend === 'real' && !switching) { setBackend('real', true); return; }
        if (elements) {
          if (resetPending) send('reset', { files: project.files });
          else { setBusy(false); startScene(); }
        }
        resolveReady();
      } else if (data.type === 'files') {
        execution.receive(data);
      } else if (data.type === 'cell') {
        if (executing === notebook) setCellState(data.cell, data.state, data.count);
        else if (executing && data.state === 'running') {
          const cell = executing.cells.find(c => c.id === data.cell);
          if (cell) cell.execution_count = data.count;
        }
      } else if (data.type === 'camera') {
        const photo = data.cameras ? stage.captureCamera.jpeg(data.cameras) : stage.captureCamera(data.camera);
        photo.then((frame) => {
          const buffers = data.cameras ? [frame.buffer] : frame.depth ? [frame.rgb.buffer, frame.depth.buffer] : [frame.rgb.buffer];
          send('camera-result', { id: data.id, request: data.request, frame }, buffers);
        }, (error) => send('camera-result', { id: data.id, request: data.request, error: error.message }));
      } else if (data.type === 'kernel' || data.type === 'comm-done') {
        queueOutput(data);
      } else if (data.type === 'scene-reset') {
        resetting = false; send('activate'); setBusy(false); setStatus(msg.notebook.reset);
      } else if (data.type === 'reset') {
        resetPending = false; setBusy(false); startScene();
        elements.ui.toast(msg.notebook.restored);
      } else if (data.type === 'output') {
        queueOutput({ cell: data.cell, kind: 'stream', content: { name: data.name, text: data.text } });
      } else if (data.type === 'finished') {
        permission.end();
        releaseRemote();
        clearTimeout(stopTimer);
        const version = outputGeneration;
        void outputQueue.then(() => {
          if (disposed || version !== outputGeneration) return;
          if (data.stopped) follow?.cancel(); else follow?.finish();
          if (switching) return;
          execution.finish(data.success && !data.stopped, data.stopped ? 'Stopped' : undefined);
          setBusy(false); finishCells(data.stopped ? 'stopped' : data.success ? 'done' : 'error');
          setStatus(data.stopped ? msg.notebook.edited : data.success ? msg.notebook.finished : msg.notebook.failed);
          forceInput?.cancel();
        });
      } else if (data.type === 'error') runtimeError(data);
    },
  }, project.files);
  const findOutput = (id) => elements?.detail.querySelector(`[data-cell="${id}"] .cell-result`);
  function clearCell(c, book = notebook) {
    c.outputs = [];
    clearOnOutput.delete(c);
    if (book !== notebook) return;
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
    execution.receive(data);
    const book = busy ? executing : notebook;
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
      if (!await widgetUI?.capture(data) && version === outputGeneration && !disposed) appendOutput(data, book);
    }).catch((error) => {
      if (version === outputGeneration && !disposed) {
        appendOutput({ cell: data.cell, kind: 'stream', content: { name: 'stderr', text: `${error.message}\n` } }, book);
      }
    });
  }
  function outputBlock(item) {
    if (!item.data) return renderTextOutput(item);
    return item.data[widgetViewMime] && widgetUI ? widgetUI.render(item.data[widgetViewMime], item.data) : renderBundle(item.data);
  }
  function appendOutput(data, book) {
    const visible = book === notebook;
    const c = visible ? cellsById.get(data.cell) : book?.cells.find(c => c.id === data.cell);
    if (c?.cell_type !== 'code') return;
    const output = visible && findOutput(data.cell);
    if (data.kind === 'clear_output') {
      if (data.content.wait) clearOnOutput.add(c); else clearCell(c, book);
      return;
    }
    if (clearOnOutput.has(c)) clearCell(c, book);
    const item = notebookOutput(data);
    if (!item) return;
    const id = data.content.transient?.display_id;
    if (id) displayIds.set(item, id);
    if (data.kind === 'update_display_data') {
      if (!id) return;
      for (const cell of book.cells) {
        const items = cell.outputs || [], area = visible && findOutput(cell.id);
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
      if (output) output.lastElementChild.replaceWith(outputBlock(last));
    } else {
      if (item.output_type === 'stream') item.text = item.text.slice(-24000);
      c.outputs.push(item);
      if (output) output.append(outputBlock(item));
    }
    while (c.outputs.length > 100) {
      c.outputs.shift();
      if (!output) continue;
      widgetUI?.release(output.firstElementChild);
      output.firstElementChild.remove();
    }
    if (!output) return;
    output.hidden = false;
    if (item.output_type === 'stream') output.parentElement.scrollTop = output.parentElement.scrollHeight;
  }
  async function startScene() {
    if (backend !== 'sim' || disposed || switching || resetting || !loaded) return;
    const manifest = project.files.get(sceneManifest);
    if (manifest != null) {
      const route = workerRoute;
      const current = () => !disposed && workerRoute === route && loaded && resetting;
      resetting = true;
      setBusy(false);
      try {
        const { path } = JSON.parse(manifest);
        const config = await prepareScene(project, path, templateFor(entry));
        if (!current()) return;
        await sendLab({ action: 'apply', ...config });
      } catch (error) {
        if (current()) elements.ui.toast(sceneManifest + ' · ' + error.message);
      }
      if (!current()) return;
      resetting = false;
      setBusy(false);
    }
    send('activate');
    run(notebook.cells.filter((c) => c.cell_type === 'code' && hasCellDirective(c, 'run_on_startup')));
  }
  function runAll(owner) {
    const code = notebook.cells.filter((c) => c.cell_type === 'code');
    const cells = code.filter((c) => !hasCellDirective(c, 'skip_run_all'));
    return run(cells, { owner, batch: true, restart: cells.length === code.length });
  }
  function stop({ release = true } = {}) {
    follow?.cancel();
    if (!busy) return;
    permission.end();
    if (release) releaseRemote();
    runtime.stop();
    setStatus(msg.common.stopping);
    forceInput?.cancel();
    clearTimeout(stopTimer);
    stopTimer = setTimeout(() => {
      execution.finish(false, 'Interrupted');
      loaded = false; finishCells('stopped'); setBusy(false); resetWidgets(); runtime.restart();
      setStatus(msg.notebook.restarting);
    }, 800);
  }
  function run(cells, { batch = false, restart = false, owner = 'user', name, fast = false } = {}) {
    if (!cells.length || switching || resetting || disposed) return;
    if (!loaded) { setStatus(msg.notebook.preparing); return; }
    if (busy) return;
    follow?.cancel();
    if (restart) { clearOutputs(); resetWidgets(); }
    else if (!name) for (const c of cells) clearCell(c);
    executing = name ? undefined : notebook;
    setBusy(true);
    if (batch && !elements.detail.hidden) follow?.start();
    const { changes, done } = execution.begin(owner, name);
    if (backend === 'real') permission.begin(owner, cells.map(c => sourceText(c.source)).join('\n\n'), remote);
    send('run', { changes, fast, cells: cells.map((c) => ({ id: c.id, source: sourceText(c.source) })), restart });
    return done;
  }
  async function exportNotebook(path) {
    if (!books.has(path)) return;
    const exported = structuredClone(books.get(path));
    exported.metadata.kernelspec ??= { display_name: 'Python 3', language: 'python', name: 'python3' };
    if (!exported.cells.some(c => c.id === 'metalbrew-execution-environment') &&
        exported.cells.some((c) => c.cell_type === 'code' && /\b__(?:SIM|REAL)__\b/.test(sourceText(c.source)))) {
      exported.cells.unshift({ cell_type: 'code', id: 'metalbrew-execution-environment', metadata: {}, outputs: [], execution_count: null, source: environmentSource });
    }
    const widgets = await widgetUI?.get_state({ drop_defaults: true });
    if (widgets && Object.keys(widgets.state).length) exported.metadata.widgets = { [widgetStateMime]: widgets };
    for (const c of exported.cells) for (const item of c.outputs || []) {
      const id = item.data?.[widgetViewMime]?.model_id;
      if (id && !Object.hasOwn(widgets?.state || {}, id)) delete item.data[widgetViewMime];
    }
    return JSON.stringify(exported, null, 2);
  }
  function translateIntroduction() {
    const article = document.getElementById('notebook-introduction');
    if (article) updateIntroduction(article, renderMarkdown(page.intro[locale]));
  }
  function mount({ interaction, detail, ui }) {
    window.addEventListener('languagechange', translateIntroduction);
    elements = { interaction, detail, ui };
    ui.configureSimulation(latestMeta.simulation);
    interaction.classList.remove('preparing');
    interaction.classList.add('notebook-intro'); detail.classList.add('notebook-window');
    const info = original.metadata.metalbrew;
    interaction.innerHTML = sceneIntroduction(entry, renderMarkdown(page.intro[locale]), 'notebook-introduction');
    topbar = createTopbar({
      interaction, resetScene, forceConfig, dragEnabled,
      cameras: latestMeta.cameraMounts && wristCameras.notebookControls,
      onDrag(enabled, strength) { dragEnabled = enabled; forceStrength = strength; updateInputs(); },
    });
    if (latestMeta.cameraMounts) {
      wristCameras.setScene(latestMeta.cameraMounts, topbar.cameraMenu);
      wristCameras.setReady(true);
    }
    const realNotice = sim2real ? `<div class="notebook-real-notice" inert><div><div><span class="icon">${glyph(Info, 17)}</span><span>${msg.notebook.confirmPrefix} <strong data-real-id></strong> ${msg.notebook.confirmSuffix}</span><button type="button" data-nb="dismiss-real">OK</button></div></div></div>` : '';
    const parameterNotice = `<div class="cell-parameter-notice" inert><div><div class="cell-parameter-notice-body">
      <span class="icon" aria-hidden="true">${glyph(Info, 17)}</span><span role="status">${msg.notebook.changed}</span>
      <button type="button" data-nb="run-cell">${msg.notebook.rerun}</button>
    </div></div></div>`;
    detail.innerHTML = `<header class="notebook-toolbar"><div class="notebook-window-actions"><div class="notebook-execution">${button('run-all', msg.notebook.runAll, Play, 'notebook-traffic green')}<div class="notebook-running" aria-hidden="true" inert><span class="notebook-running-label">${msg.notebook.runningPython}</span><button type="button" data-nb="stop" class="danger-action" aria-label="${msg.notebook.stopExecution}">${Square({ theme: 'filled', size: 14, fill: 'currentColor' })}<span>${msg.notebook.stop}</span></button></div></div>${button('download', msg.createMode.exportWorkspace, Download, 'notebook-traffic yellow')}${button('reset', msg.createMode.resetWorkspace, Refresh, 'notebook-traffic red')}</div></header>${realNotice}<div class="notebook-status" role="status"></div><div class="cr-document-scroll"><div class="notebook-document"></div></div>`;
    const doc = detail.querySelector('.notebook-document');
    function mountCell(c, row) {
      if (c.cell_type === 'markdown') {
        row.className = 'notebook-markdown';
        row.dataset.markdown = c.id;
        row.innerHTML = renderMarkdown(sourceText(c.source));
        return;
      }
      row.innerHTML = `<section class="notebook-cell" data-cell="${c.id}"><header><span class="cell-heading">${codeFoldButton(false, 'data-nb="toggle-cell"', `source-${c.id}`)}<strong>Python</strong><span class="cell-label" hidden></span> <small class="cell-state"></small></span><div>${button('run-cell', msg.notebook.runCell, Play, 'cell-action')}${button('copy-cell', msg.notebook.copy, Copy, 'cell-action')}</div></header><div class="cell-source" id="source-${c.id}"><div class="cell-editor"></div>${codeFoldButton(true, 'data-nb="toggle-cell"', `source-${c.id}`)}</div><div class="cell-output" aria-label="${msg.notebook.output}">${parameterNotice}<div class="notebook-form" hidden></div><div class="cell-result" hidden></div></div></section>`;
      const cell = row.firstElementChild;
      row.replaceWith(cell);
      row = cell;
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
        extensions: [Prec.high(keymap.of([...searchKeymap, { key: 'Shift-Enter', run() { run([c]); return true; } }])), notebookCompletion, environmentStyle.of(notebookBackend.of(backend)), environmentHighlight()],
        change(value) { c.source = value; updateForm(); if (!applying) project.write(project.book, documentSource(notebook), 'editor'); },
        measure() { if (!disposed) updateFold(c.id); },
      });
      updateForm();
      if (c.outputs.length) {
        const output = row.querySelector('.cell-result');
        output.hidden = false;
        for (const item of c.outputs) output.append(outputBlock(item));
      }
      row.querySelector('[data-nb="run-cell"]').disabled = busy || !loaded;
      row.querySelector('.cell-output').inert = busy;
      editors.set(c.id, editor);
      foldObserver.observe(editor.dom);
      updateFold(c.id);
    }
    function reconcile(cells, origin) {
      applying = true;
      const rows = new Map([...doc.children].map(row => [row.dataset.cell || row.dataset.markdown, row]));
      const types = new Map(cells.map(c => [c.id, c.cell_type]));
      for (const [id, row] of rows) {
        if (types.get(id) === cellsById.get(id)?.cell_type && origin !== 'reset') continue;
        rows.delete(id);
        const editor = editors.get(id);
        if (editor) { foldObserver.unobserve(editor.dom); editor.destroy(); editors.delete(id); }
        clearTimeout(cellStates.get(id)?.timer); cellStates.delete(id);
        widgetUI?.release(row); row.remove(); cellsById.delete(id);
      }
      notebook.cells = cells.map((next, index) => {
        let c = cellsById.get(next.id);
        const row = rows.get(next.id);
        if (!row) {
          c = next;
          cellsById.set(c.id, c);
          const element = document.createElement('article');
          doc.insertBefore(element, doc.children[index] || null);
          mountCell(c, element);
        } else {
          if (row !== doc.children[index]) doc.insertBefore(row, doc.children[index] || null);
          if (sourceText(next.source) !== sourceText(c.source)) {
            const editor = editors.get(c.id);
            if (editor) editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: sourceText(next.source) } });
            else { c.source = next.source; if (origin !== 'markdown') row.innerHTML = renderMarkdown(sourceText(c.source)); }
          }
        }
        c.metadata = next.metadata || {};
        return c;
      });
      applying = false;
    }
    reconcile(notebook.cells);
    project.subscribe((changes, origin, move) => {
      if (origin === 'editor') return;
      if (origin === 'reset') books.clear();
      for (const [path, value] of changes) {
        if (value !== undefined || !books.has(path)) continue;
        const dest = move && move.to + path.slice(move.from.length);
        if (isNotebook(dest)) books.set(dest, books.get(path));
        books.delete(path);
      }
      for (const [path, value] of changes) {
        if (value == null || move || !books.has(path)) continue;
        if (books.get(path) !== notebook) books.delete(path);
        else {
          const next = parseDocument(value);
          Object.assign(notebook, next, { cells: notebook.cells });
          reconcile(next.cells, origin);
        }
      }
      if (project.book && books.get(project.book) === notebook) return;
      if (!project.book && !notebook.cells.length) return;
      follow?.cancel();
      folds.clear();
      notebook = readBook(project.book);
      reconcile(notebook.cells, 'reset');
    });
    follow = createNotebookFollow(doc.parentElement);
    detail.onclick = async (event) => {
      const action = event.target.closest('[data-nb]')?.dataset.nb;
      if (!action) return;
      const id = event.target.closest('[data-cell]')?.dataset.cell;
      if (action === 'dismiss-real') { remoteNotice = false; updateEnvironment(); }
      else if (action === 'stop') stop();
      else if (action === 'run-cell') run([cellsById.get(id)]);
      else if (action === 'toggle-cell') {
        const c = cellsById.get(id);
        folds.set(id, !(folds.get(id) ?? c.metadata?.metalbrew?.collapsed));
        updateFold(id);
      } else if (action === 'copy-cell') {
        const text = editors.get(id).state.doc.toString();
        try { await copyText(text); ui.toast(msg.notebook.copied); } catch { ui.toast(msg.notebook.copyFailed); }
      } else if (action === 'download') {
        try { await downloadWorkspace(project, exportNotebook); } catch (error) { onError(error.message); }
      } else if (action === 'reset' && !busy) {
        if (!await ask(msg.createMode.resetWorkspace, msg.createMode.resetHint, msg.createMode.resetWorkspace) || disposed || busy) return;
        follow.cancel();
        project.reset(); execution.reset();
        create.reset();
        clearOutputs(); resetWidgets(); resetPending = true; setBusy(true);
        send('reset', { files: project.files });
        for (const id of editors.keys()) updateFold(id);
      }
    };
    imagePreview = createImagePreview(detail, () => follow.cancel());
    forceInput = createForceInput(stage, () => visual, value => send('drag', { value }), {
      allows: body => latestMeta.movable[Number(body.name.slice(5))],
    });
    if (sim2real) {
      robotPanel = createRobotPanel({
        interaction, host: topbar.node, change: syncRemote, state: remoteState,
        switchMode: (real) => setBackend(real ? 'real' : 'sim'),
        beforeDisconnect: () => { if (backend === 'real') stop({ release: false }); },
        control: (event) => remotePort?.postMessage({ type: 'remote-control', event }),
      });
      document.addEventListener('visibilitychange', visibility);
      updateEnvironment();
    }
    create = createSidebar({
      project, execution, interaction, detail, ui, editors, entry, exportNotebook, permission, stage,
      status: () => ({
        backend: switching || backend, busy, switching: !!switching, ready: !disposed && loaded && !resetting,
        robot: latestMeta.robot, device: remote?.info.id, permission: permission.mode, notebook: project.book,
        joints: latestMeta.joints, simulation: latestFrame?.status, cameras: Object.keys(latestMeta.cameras || {}),
      }),
      runAll, runCell: (id, owner) => run([cellsById.get(id)], { owner }),
      runCode: (source, name, owner, fast) => run([{ id: 'script', source }], { owner, name, fast }),
      lab, getVisual: () => visual,
      stop, resetScene,
    });
    topbar.frame(latestFrame.status, ui.observeSimulation(latestFrame.status));
    setBusy(false);
  }
  function canControl() {
    return !disposed && loaded && !busy && !switching && !resetting && backend === 'sim';
  }
  function resetScene() {
    if (!canControl()) return;
    resetting = true;
    setBusy(false);
    send('reset-scene');
  }
  function visibility() {
    if (document.hidden && backend === 'real' && busy) stop();
  }
  function updateInputs() {
    if (!forceInput) return;
    forceInput.enabled = dragEnabled && backend === 'sim' && loaded && !switching && !resetting && !resetPending;
    forceInput.strength = forceStrength;
  }
  return { ready, mount, resetScene, enableInputs() { updateInputs(); startScene(); }, attach(model) { visual = model; visual.update(latestFrame); visual.setEnvironmentGhosted(backend === 'real'); }, dispose({ preserveUI = false } = {}) {
    window.removeEventListener('languagechange', translateIntroduction);
    create?.freeze();
    clearLab('Scene changed');
    permission.end();
    releaseRemote();
    topbar?.dispose();
    execution.finish(false, 'Scene changed');
    if (!disposed && elements && latestMeta?.cameraMounts) {
      wristCameras.setReady(false);
      wristCameras.setScene(null);
    }
    follow?.dispose(); foldObserver.disconnect();
    disposed = true; remotePort?.close(); remotePort = null; document.removeEventListener('visibilitychange', visibility); robotPanel?.dispose(); readyReject(new DOMException(msg.loading.changed, 'AbortError')); clearTimeout(stopTimer); runtime.disconnect(generation);
    for (const status of cellStates.values()) clearTimeout(status.timer);
    cellStates.clear();
    resetWidgets();
    imagePreview?.dispose();
    forceInput?.dispose(); visual?.setEnvironmentGhosted(false);
    const releaseUI = () => {
      create?.dispose();
      for (const editor of editors.values()) editor.destroy();
      editors.clear();
      if (elements) elements.detail.onclick = null;
    };
    if (preserveUI) return releaseUI;
    releaseUI();
  } };
}
