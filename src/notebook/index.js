import { clearCapabilities } from '../workspace/rua-capabilities.js';
import { pythonStatus } from './environment.js';
import { cameraPlacement, robotPlacement, editPlacement } from './placement.js';
import { bodyPose, objectControls } from './object-controls.js';
import { deviceRoutes } from '../sim2real/routes.js';
import { frameBuffers } from './frame-buffers.js';
import { prepareModel, realRobot } from '../sim2real/devices.js';
import { editRobots } from './layout.js';
import { editLayout, canChangeEffector } from '../workspace/layout.js';
import { turns } from '../create/storage.js';
import { reloadWorkspace } from '../create/host.js';
import { validateScripts } from '../workspace/modules.js';
import { createVision } from '../vision/catalog.js';
import { geometrySource } from '../workspace/geometry.js';
import { visualLayer } from '../workspace/visual.js';
import { sceneManifest, prepareScene } from '../workspace/scene.js';
import { renderEnvironment } from './environment-view.js';
import { agentTasks } from './tasks.js';
import { robotChip, robotTrack } from '../create/occupancy.js';
import { createPermission } from '../create/permission.js';
import { canTeleop } from '../ui/device.js';
import { createTopbar } from '../ui/topbar.js';
import { createSidebar } from '../create/sidebar.js';
import { createForceInput } from '../teleop/force-input.js';
import { ask } from '../ui/prompt.js';
import { loadProject } from '../workspace/bundle.js';
import {
  documentSource,
  downloadWorkspace,
  installWorkspace,
  isNotebook,
  parseDocument,
  sourceText,
} from '../workspace/store.js';
import { createExecution } from '../create/session.js';
import { searchKeymap } from '@codemirror/search';
import { keymap } from '@codemirror/view';
import { locale, msg } from '../locales/index.js';
import { Compartment, Prec } from '@codemirror/state';
import { createCameraNodes } from './camera-nodes.js';
import { cameraPanel } from './camera-panel.js';
import { realCameras } from '../sim2real/camera-nodes.js';
import { createRobotPanel } from '../sim2real/panel.js';
import './style.css';
import { createPythonEditor, codeFoldButton, updateCodeFold } from '../python/editor.js';
import Play from '@icon-park/svg/es/icons/PlayOne';
import Download from '@icon-park/svg/es/icons/Download';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import Check from '@icon-park/svg/es/icons/Check';
import Copy from '@icon-park/svg/es/icons/Copy';
import Info from '@icon-park/svg/es/icons/Info';
import Square from '@icon-park/svg/es/icons/Square';
import { renderGlyph as glyph } from '../ui/lite-icons.js';
import { copyText } from '../ui/scene-controls.js';
import { createNotebookFollow } from './follow.js';
import {
  environmentHighlight,
  notebookBackend,
  notebookCompletion,
  notebookDirectives,
} from './directives.js';
import { renderSourceForm } from './form.js';
import { notebookOutput, renderBundle, renderMarkdown, renderTextOutput, widgetViewMime } from './output.js';
import { createImagePreview } from './image-preview.js';
import { sandboxWorker } from '../sandbox/worker.js';
import { homePath, renderHome } from '../ui/home.js';
import { reloadPlan } from '../workspace/reload.js';
import { configuredEntry, sameConfig } from '../workspace/config.js';
import { prepareSpare } from './runtime.js';

const button = (action, text, symbol, cls = '') =>
  `<button type="button" class="${cls}" data-nb="${action}" aria-label="${text}" title="${text}">${glyph(symbol, action === 'run-cell' ? 19 : 18)}<span>${text}</span></button>`;

const widgetStateMime = 'application/vnd.jupyter.widget-state+json';

const environmentSource = `import os

backend = os.environ.get("METALBREW_BACKEND", "sim")
if backend not in ("sim", "real"):
    raise ValueError("METALBREW_BACKEND must be sim or real")
__SIM__ = backend == "sim"
__REAL__ = backend == "real"`;

const hasCellDirective = (cell, directive) =>
  notebookDirectives(sourceText(cell.source)).settings.has(directive);

export function createNotebook({
  page,
  reload,
  createRuntime,
  prepareVisual,
  replaceVisual,
  showReset,
  onFrame,
  setEffector,
  stage,
  generation,
  resource,
  progress,
  onError,
  runtime,
  sim2real,
  wristCameras,
}) {
  const project = page.project,
    entry = page.entry;
  const vision = createVision(project, ({ body, node }) => {
    if (node) return layer?.nodes.get(node);
    const named = (group) => group?.userData.name === body;
    return custom?.bodies.find(named) ?? visual?.bodies.find(named);
  });
  let initialRender,
    sceneLoaded = true;
  const info = page.notebook?.metadata.metalbrew ?? { title: entry.title };
  let home, guide, homeSource, homeStyle;
  const books = new Map();
  function readBook(path) {
    if (!path) return { metadata: {}, cells: [] };
    if (!books.has(path)) books.set(path, parseDocument(project.files.get(path)));
    return books.get(path);
  }
  let notebook = readBook(project.book),
    executing;
  let sceneError = '',
    dismissSceneError;
  let resetting = false,
    reloading = false,
    topbar;
  const execution = createExecution(project, onError);
  const folds = new Map();
  let create,
    unsubscribe,
    applying = false;
  const scripts = new Map();
  function watchScript(session) {
    clearTimeout(scripts.get(session));
    scripts.set(
      session,
      setTimeout(() => {
        runtimeError(Error('JavaScript Worker unresponsive'));
        loaded = false;
        if (backend === 'real') setBackend('real', true);
        else runtime.restart();
      }, 10000),
    );
  }
  function send(type, value, transfer) {
    if (type === 'run' && value.javascript) watchScript(value.session ?? 'workspace');
    runtime.send(type, value, transfer);
  }
  const environmentStyle = new Compartment();
  let backend = 'sim',
    switching,
    remote,
    paired = [],
    robotPanel,
    remoteNotice = false;
  let workerRoute = 0;
  let switched;
  const roster = (connections = false) => ({
    sim: latestMeta.robots.map(({ id, identity, color, model, effector, end_effector, cameras }) => ({
      id,
      identity,
      color,
      model,
      effector,
      tools: { left: end_effector, right: end_effector },
      cameras,
    })),
    real: paired.map((device) => {
      const robot = realRobot(device);
      if (connections) robot.connection = device.connectionId;
      return robot;
    }),
  });
  let cameraUI, cancelPlacement;
  const hasCamera = () => !!sim2real && !!realCameras().length;
  const cameraNodes = createCameraNodes({
    project,
    entry,
    stage,
    lab,
    state: () => ({
      mode: backend,
      real: !!sim2real,
      switching,
      robots: latestMeta.robots,
      snapshot: latestFrame,
      devices: paired,
    }),
    changed() {
      cameraUI?.refresh();
      if (!remote && !hasCamera() && (switching || backend) === 'real') void setBackend('sim', true);
    },
  });
  const confirm = (device, source, request, signal) =>
    ask(
      msg.createMode.approveReal,
      device + ' · ' + request.op + ' · ' + msg.createMode.realImpact,
      msg.createMode.allowOnce,
      { signal, source },
    );
  const permission = createPermission(confirm, stop);
  const owners = new Map();
  const tasks = agentTasks({
    createRuaWorker: () => sandboxWorker('rua'),
    project,
    send,
    confirm,
    devices: () => paired,
    notebook: () => notebook,
    hasCellDirective,
    report: onError,
    release: releaseSession,
    changed: taskChanged,
  });
  const { routes, releaseRemote, closeRoutes, connectRoute, interruptOwned } = deviceRoutes(
    (session) => (session === 'workspace' ? permission : tasks.get(session)?.permission),
    () => !disposed && backend === 'real' && !switching && !document.hidden,
  );
  function ownership({ session, robot, active }) {
    const task = tasks.get(session);
    if (active) {
      if (!task && session !== 'workspace') return;
      owners.set(robot, session);
    } else if (owners.get(robot) === session) owners.delete(robot);
    else return;
    refreshControl();
    const color =
      backend === 'real'
        ? roster().real.find((r) => r.id === robot)?.color
        : latestMeta.robots?.find((r) => r.id === robot)?.color;
    if (task) {
      if (active)
        task.chat.robots.set(robot, {
          id: robot,
          color,
          backend,
          release: () => releaseRobot(robot, session),
        });
      else task.chat.robots.delete(robot);
      task.chat.task?.changed();
      taskChanged();
    } else if (session === 'workspace') {
      const row = elements?.detail.querySelector('.workspace-robots');
      if (!row) return;
      const track = robotTrack(row);
      const chip = [...track.children].find((item) => item.dataset.id === robot);
      if (!active) return chip?.remove();
      if (chip) return;
      track.append(robotChip({ id: robot, color, backend, release: () => releaseRobot(robot, session) }));
    }
  }
  function refreshControl() {
    if (!topbar || backend !== 'real' || !remote) return;
    const session = owners.get(remote.id);
    const owner = session === 'workspace' ? session : tasks.get(session)?.source;
    topbar.remoteStatus(remote, owner);
  }
  function releaseRobot(robot, session) {
    if (owners.get(robot) !== session) return;
    if (session === 'workspace') stop();
    else tasks.get(session)?.stopMotion();
  }
  function exitRobot(id) {
    if (backend === 'real') return paired.find((device) => device.id === id)?.idle();
    const owner = owners.get(id);
    if (owner) releaseRobot(id, owner);
    else create?.leaveTeleop();
    control({ type: 'task-stop', robot: id });
  }
  function releaseSession(session, retain = false) {
    for (const route of routes.values()) if (route.session === session) releaseRemote(route)?.catch(onError);
    if (retain) return;
    for (const [robot, owner] of owners) if (owner === session) ownership({ session, robot, active: false });
  }
  function interruptControl(session, reason, event) {
    if (session === 'workspace') stop();
    else tasks.get(session)?.interruptControl(reason, event);
  }
  function updateEnvironment() {
    if (!elements || !sim2real) return;
    const { detail } = elements,
      real = backend === 'real';
    detail.classList.toggle('is-real', real);
    visual?.setEnvironmentGhosted(real, [visual.scene, layer?.root]);
    custom?.showLabels(!real);
    const notice = detail.querySelector('.notebook-real-notice');
    robotPanel?.updateMode(remote || real ? { real, switching, cameraOnly: !remote } : null);
    notice.classList.toggle('is-visible', real && !!remote && remoteNotice);
    notice.inert = !(real && !!remote && remoteNotice);
    notice.querySelector('[data-real-id]').textContent = remote?.id || '';
    topbar.environment(real);
    topbar.instances(real ? paired.map(realRobot) : latestMeta.robots, real ? remote?.id : selected, real);
    refreshControl();
    topbar.refreshLayout();
    cameraUI?.refresh();
    updateReset();
    updateInputs();
  }
  async function selectRobot(next, id, signal) {
    if (switching || disposed) throw Error(msg.studio.busy);
    if (next === 'real') {
      const device = id == null ? remote : paired.find((d) => d.id === id);
      if (!device && (id != null || !hasCamera())) throw Error(msg.robot.offline);
      if (device !== remote) robotPanel.select(device, null, false);
    } else if (id != null) {
      if (!latestMeta.robots.some((r) => r.id === id)) throw Error('Unknown robot: ' + id);
      if (backend === 'sim') focusRobot(id);
      else selected = id;
    }
    if (next !== backend) {
      await setBackend(next, false, signal);
      if (disposed || backend !== next) throw Error('Environment changed');
    }
    return { backend, selected: backend === 'real' ? remote?.id : selected };
  }
  function setBackend(next, force = false, signal, disconnect) {
    if (
      disposed ||
      reloading ||
      (!force && (next === (switching || backend) || (next === 'real' && !remote && !hasCamera())))
    )
      return;
    cancelPlacement?.();
    switched?.();
    switched = null;
    permission.end();
    create?.leaveTeleop();
    switching = next;
    forceInput?.cancel();
    resetting = false;
    execution.finish(false, 'Backend changed to ' + next);
    cancelRecovery();
    create?.stopAgent({
      except: signal,
      keepGlobal: (chat) => disconnect || chat.robots.size,
      reason: disconnect,
    });
    for (const session of new Set(owners.values())) {
      const task = tasks.get(session);
      if (task && task.signal !== signal)
        task.interruptControl(disconnect || 'Backend changed to ' + next.toUpperCase());
    }
    tasks.dispose(backend === 'real');
    releaseSession('workspace');
    closeRoutes();
    workerRoute++;
    if (busy) runtime.stop();
    follow?.cancel();
    resetWidgets();
    clearOutputs();
    loaded = false;
    if (busy) setBusy(false);
    setStatus(msg.notebook.switching);
    updateEnvironment();
    const devices = next === 'real' ? paired.map(connectRoute) : [];
    const done = new Promise((resolve) => {
      switched = resolve;
    });
    clearLab('Backend changed');
    runtime.switchBackend(
      { backend: next, devices, selected: next === 'real' ? remote?.id : selected, route: workerRoute },
      project.files,
    );
    return done;
  }
  let pendingDevices;
  async function syncRemote(value, reason, devices, activate = false) {
    if (disposed) return;
    pendingDevices = devices;
    const missing = devices.filter((device) => !device.model.xml);
    if (missing.length) {
      try {
        await Promise.all(missing.map(prepareModel));
      } catch (error) {
        if (!disposed && pendingDevices === devices) onError(error.message);
        return;
      }
      if (disposed || pendingDevices !== devices) return;
    }
    paired = devices;
    remote = value;
    const disconnected = reason?.message || msg.robot.disconnected;
    if (!value && !hasCamera() && (switching || backend) === 'real')
      return setBackend('sim', true, undefined, disconnected + ' · ' + msg.robot.switchedToSim);
    if (switching === 'real') return setBackend('real', true);
    if (backend === 'real' && !switching) {
      const removed = [];
      for (const [device, route] of routes)
        if (!paired.includes(device)) {
          removed.push(device.id);
          interruptControl(owners.get(device.id), device.id + ' · ' + disconnected);
          releaseRemote(route)?.catch(onError);
          route.port.close();
          routes.delete(device);
        }
      const added = paired.filter((d) => !routes.has(d)).map(connectRoute);
      send(
        'devices',
        { added, removed, selected: value?.id },
        added.map((d) => d.port),
      );
    } else if (value && activate && !switching) return setBackend('real');
    create?.backend();
    updateEnvironment();
  }
  function remoteState(value, device) {
    routes.get(device)?.port.postMessage({ type: 'remote-state', state: value });
  }

  const forceConfig = info.force || { default: 1, min: 0.25, max: 4 };
  let widgetUI,
    imagePreview,
    outputQueue = Promise.resolve(),
    outputGeneration = 0;
  const clearOnOutput = new Set(),
    displayIds = new WeakMap();
  let forceStrength = forceConfig.default;
  let loaded = false,
    disposed = false,
    busy = false,
    widgetRunning = false,
    stopTimer,
    overdue = false;
  let selected;
  let latestFrame, latestMeta, visual, elements, forceInput, objects, follow;
  let dragEnabled = info.inputs?.external_force ?? true;
  const cellsById = new Map(notebook.cells.map((cell) => [cell.id, cell]));
  const editors = new Map(),
    cellStates = new Map();
  const foldObserver = new ResizeObserver((entries) => {
    for (const { target } of entries) updateFold(target.closest('[data-cell]').dataset.cell);
  });
  let readyResolve, readyReject;
  const ready = new Promise((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });
  function resolveReady() {
    if (loaded && latestFrame) readyResolve({ frame: latestFrame, meta: latestMeta });
  }

  function updateFold(id) {
    const c = cellsById.get(id);
    const row = elements?.detail.querySelector(`[data-cell="${id}"]`);
    const editor = editors.get(id);
    if (!row || !editor) return;
    updateCodeFold(
      row,
      editor,
      folds.get(id) ?? !!c.metadata?.metalbrew?.collapsed,
      '[data-nb="toggle-cell"]',
      c.metadata?.metalbrew?.previewLines === 0 ? 0 : undefined,
    );
  }

  function resetWidgets() {
    outputGeneration++;
    widgetRunning = false;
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
    running.setAttribute('aria-hidden', String(!value));
    running.inert = !value;
    elements.detail
      .querySelectorAll('[data-nb="run-all"],[data-nb="download"],[data-nb="reset"]')
      .forEach((el) => {
        el.inert = value;
        el.setAttribute('aria-hidden', String(value));
      });
    elements.detail.querySelectorAll('[data-nb="run-all"],[data-nb="run-cell"]').forEach((el) => {
      el.disabled = value || !loaded || !!sceneError;
    });
    elements.detail.querySelectorAll('.cell-output').forEach((el) => {
      el.inert = value;
    });
    elements.detail.querySelector('[data-nb="reset"]').disabled = value;
    create?.sync();
    updateReset();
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
    const control = row.querySelector(
      ':scope > header .cell-action:is([data-nb="run-cell"],[data-nb="stop"])',
    );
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
      row.querySelector('.cell-state').textContent = {
        running: msg.notebook.running,
        done: msg.common.done,
        stopped: msg.common.stopped,
        error: msg.notebook.error,
      }[state];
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
  let custom,
    layer,
    serial = 0;
  function setLayer(next) {
    layer?.show(visual, false);
    layer?.dispose();
    layer = next;
    if (layer) {
      stage.scene.add(layer.root);
      layer.show(visual, true);
    }
    stage?.invalidate();
  }
  let pendingLayout, frameMeta;
  const pending = new Map();
  function lab(input) {
    if (sceneError) throw Error(sceneError);
    if (disposed || !loaded || switching || resetting || reloading || backend !== 'sim')
      throw Error('Requires idle SIM');
    return sendLab(input);
  }
  async function sendLab(input) {
    if (input.robots) await visual.prepareRobots(input.robots);
    if (disposed) throw Error('Scene changed');
    const request = ++serial;
    return new Promise((resolve, reject) => {
      pending.set(request, { resolve, reject, scene: input.action === 'apply' ? input : null });
      send('lab', { request, input });
    });
  }
  let mountedAssembly;
  function clearLab(reason, keepEnvironment = false, file) {
    if (layer && !(keepEnvironment && file && layer.matches(file))) setLayer(null);
    if (!keepEnvironment) {
      custom?.dispose();
      custom = null;
      mountedAssembly = undefined;
    }
    for (const timer of scripts.values()) clearTimeout(timer);
    scripts.clear();
    for (const task of pending.values()) task.reject(Error(reason));
    pending.clear();
  }
  function setSceneError(message) {
    if (sceneError === message) return;
    sceneError = message;
    topbar?.sceneError(message);
    dismissSceneError?.();
    dismissSceneError = message
      ? elements?.ui.toast(message, {
          type: 'error',
          persistent: true,
          action: { label: msg.createMode.resetScene, run: resetScene },
        })
      : undefined;
    if (message) {
      cancelPlacement?.();
      create?.leaveTeleop();
      forceInput?.cancel();
    }
  }
  function runtimeError(error) {
    switched?.();
    switched = switching = null;
    if (error.type === 'scene-error') setSceneError(error.message);
    else clearLab(error.message);
    const message = error.message || msg.notebook.pythonFailed;
    resetting = false;
    cancelRecovery();
    tasks.dispose();
    releaseSession('workspace');
    permission.end();
    closeRoutes();
    create?.stopAgent({ reason: message });
    execution.finish(false, message);
    follow?.finish();
    setBusy(false);
    finishCells('error');
    if (!elements) return readyReject(new Error(message));
    if (error.type === 'scene-error') return;
    setStatus(loaded ? msg.notebook.runtimeError : msg.notebook.startupFailed);
    onError(message);
  }
  function mountWorld(render, assembly) {
    elements.ui.configureSimulation(latestMeta.simulation, visual.customRendering);
    objects?.select(null);
    cancelPlacement?.();
    if (!switching) create?.backend();
    visual.applyLayout(latestMeta);
    if (!custom || !assembly || assembly !== mountedAssembly) {
      custom?.dispose();
      visual.viewport?.send('environment', render);
      custom = renderEnvironment(visual, render);
      custom.labels(stage, focusRobot, place);
      custom.showLabels(backend === 'sim');
      visual.added = new Map(custom.bodies.map((body) => [Number(body.name.slice(5)), body]));
    }
    custom.clearMessages();
    mountedAssembly = assembly;
    if (topbar && backend === 'sim') focusRobot(selected);
  }
  let python;
  const handlers = {
    error: runtimeError,
    message(data) {
      if (data.type === 'js-alive') {
        if (scripts.has(data.session)) watchScript(data.session);
        return;
      }
      if (data.type === 'finished' && scripts.has(data.session)) {
        clearTimeout(scripts.get(data.session));
        scripts.delete(data.session);
      }
      if (data.type === 'environment') {
        python = data.packages ? data : null;
        return elements?.ui.configurePython(python);
      }
      if (data.type === 'cell' && data.state === 'running' && backend === 'sim' && !switching) prepareSpare();
      if (data.type === 'ownership') return ownership(data);
      if (data.type === 'teleop-denied') {
        create?.leaveTeleop();
        return elements.ui.toast(data.robot + ' · ' + msg.kernel.controlActive);
      }
      if (data.session && data.session !== 'workspace' && data.type !== 'layout-applied')
        return tasks.receive(data);
      if (data.type === 'lab-result') {
        const task = pending.get(data.request);
        pending.delete(data.request);
        if (data.error) task?.reject(Error(data.error));
        else task?.resolve(data.value);
      } else if (data.type === 'lab-model') {
        runtime.updateScene(data.request == null ? pendingLayout : pending.get(data.request).scene);
        pendingLayout = null;
        forceInput?.cancel();
        latestMeta = data.meta;
        if (!latestMeta.robots.some((r) => r.id === selected)) selected = latestMeta.robots[0]?.id;
        mountWorld(data.render);
      } else if (data.type === 'selection') {
        focusRobot(data.selected);
      } else if (data.type === 'robot-error') {
        elements.ui.toast(data.robot + ' · ' + data.message, { type: 'error' });
      } else if (data.type === 'download') resource(data);
      else if (data.type === 'package' && busy) setStatus(pythonStatus(data));
      else if (data.type === 'progress') progress(data.step, data.status);
      else if (data.type === 'backend-ready') {
        if (data.route !== workerRoute || data.backend !== switching) return;
        setSceneError('');
        backend = switching;
        switching = null;
        loaded = true;
        create?.backend();
        remoteNotice = backend === 'real';
        for (const editor of editors.values())
          editor.dispatch({ effects: environmentStyle.reconfigure(notebookBackend.of(backend)) });
        setBusy(false);
        updateEnvironment();
        if (backend === 'sim') {
          focusRobot(selected);
          if (entry.config.visual) void startScene();
          else send('activate');
        }
        switched?.();
        switched = null;
      } else if (data.type === 'snapshot') {
        if (reloading) return;
        const first = !latestFrame;
        latestFrame = data;
        if (first) resolveReady();
        if (visual) {
          renderFrame(data);
          layer?.update(data.poses);
          cameraNodes.events.dispatchEvent(new Event('snapshot'));
          forceInput?.update();
          stage?.update();
        }
        if (elements) topbar.frame(data.status, elements.ui.observeSimulation(data.status));
      } else if (data.type === 'loaded') {
        setSceneError('');
        clearLab('Runtime reloaded');
        loaded = true;
        latestMeta = data.meta;
        selected = data.selected;
        if (visual) mountWorld(data.render);
        else initialRender = data.render;
        sceneLoaded = true;
        if (data.restored && backend === 'sim' && elements) {
          setBusy(false);
          send('activate');
          return;
        }
        if (switching) return;
        if (remote && backend === 'real') {
          setBackend('real', true);
          return;
        }
        if (elements) {
          setBusy(false);
          startScene();
        }
        resolveReady();
      } else if (data.type === 'files') {
        execution.receive(data);
      } else if (data.type === 'cell') {
        if (executing === notebook) setCellState(data.cell, data.state, data.count);
        else if (executing && data.state === 'running') {
          const cell = executing.cells.find((c) => c.id === data.cell);
          if (cell) cell.execution_count = data.count;
        }
      } else if (data.type === 'vision') {
        vision.request(data);
      } else if (data.type === 'layout') {
        prepareEdit({ action: 'add', model: data.model }, data.bounds)
          .then(async (result) => {
            await visual.prepareRobots(result.config.robots);
            pendingLayout = result.config;
            data.port.postMessage(result);
          })
          .catch((error) => data.port.postMessage({ error: error.message }))
          .finally(() => data.port.close());
      } else if (data.type === 'layout-applied') {
        project.write(sceneManifest, data.source, data.session === 'workspace' ? 'user' : 'agent');
        entry.config = JSON.parse(data.source);
        cameraNodes.refresh();
      } else if (data.type === 'geometry') {
        geometrySource(project, data.path, data.bytes)
          .then(
            ({ text }) => data.port.postMessage({ text }),
            (error) => data.port.postMessage({ error: error.message }),
          )
          .finally(() => data.port.close());
      } else if (data.type === 'camera') {
        const cameraRuntime = runtime;
        const photo = data.jpeg
          ? stage.captureCamera.jpeg(data.jpeg)
          : data.views
            ? stage.captureCamera.batch(data.views)
            : stage.captureCamera(data.camera);
        photo.then(
          (frame) => {
            const buffers = data.jpeg ? [frame.buffer] : (data.views ? frame : [frame]).flatMap(frameBuffers);
            cameraRuntime.send('camera-result', { id: data.id, request: data.request, frame }, buffers);
          },
          (error) =>
            cameraRuntime.send('camera-result', { id: data.id, request: data.request, error: error.message }),
        );
      } else if (data.type === 'comm-start') {
        widgetRunning = true;
        if (backend === 'real') permission.begin('user', '', paired);
      } else if (data.type === 'kernel' || data.type === 'comm-done') {
        if (data.type === 'comm-done' && widgetRunning) {
          widgetRunning = false;
          permission.end();
        }
        queueOutput(data);
      } else if (data.type === 'output') {
        queueOutput({ cell: data.cell, kind: 'stream', content: { name: data.name, text: data.text } });
      } else if (data.type === 'finished') {
        permission.end();
        cancelRecovery();
        const version = outputGeneration;
        void outputQueue.then(() => {
          if (disposed || version !== outputGeneration) return;
          if (data.stopped) follow?.cancel();
          else follow?.finish();
          if (switching) return;
          execution.finish(data.success && !data.stopped, data.stopped ? 'Stopped' : data.reason, data.reply);
          setBusy(false);
          finishCells(data.stopped ? 'stopped' : data.success ? 'done' : 'error');
          setStatus(
            data.stopped ? msg.notebook.edited : data.success ? msg.notebook.finished : msg.notebook.failed,
          );
          forceInput?.cancel();
        });
      } else if (data.type === 'scene-error') {
        if (!switching && backend === 'sim') runtimeError(data);
      } else if (data.type === 'error') runtimeError(data);
    },
  };
  runtime.connect(generation, handlers, project.files);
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
    for (const c of notebook.cells)
      if (c.cell_type === 'code') {
        clearCell(c);
        c.execution_count = null;
      }
    elements?.detail.querySelectorAll('[data-cell]').forEach((el) => {
      delete el.dataset.state;
      el.querySelector('.cell-state').textContent = '';
    });
  }
  function queueOutput(data) {
    execution.receive(data);
    const book = busy ? executing : notebook;
    const version = outputGeneration;
    outputQueue = outputQueue
      .then(async () => {
        if (disposed || version !== outputGeneration) return;
        if (data.type === 'comm-done') {
          widgetUI?.acknowledge(data.request);
          return;
        }
        if (data.kind.startsWith('comm_')) {
          if (!widgetUI && data.kind === 'comm_open' && data.content.target_name === 'jupyter.widget') {
            const { createWidgets } = await import('./widgets.js');
            if (disposed || version !== outputGeneration) return;
            widgetUI = createWidgets(send);
          }
          await widgetUI?.receive(data);
          return;
        }
        if (!(await widgetUI?.capture(data)) && version === outputGeneration && !disposed)
          appendOutput(data, book);
      })
      .catch((error) => {
        if (version === outputGeneration && !disposed) {
          appendOutput(
            { cell: data.cell, kind: 'stream', content: { name: 'stderr', text: `${error.message}\n` } },
            book,
          );
        }
      });
  }
  function outputBlock(item) {
    if (!item.data) return renderTextOutput(item);
    return item.data[widgetViewMime] && widgetUI
      ? widgetUI.render(item.data[widgetViewMime], item.data)
      : renderBundle(item.data, item.metadata);
  }
  function appendOutput(data, book) {
    const visible = book === notebook;
    const c = visible ? cellsById.get(data.cell) : book?.cells.find((c) => c.id === data.cell);
    if (c?.cell_type !== 'code') return;
    const output = visible && findOutput(data.cell);
    if (data.kind === 'clear_output') {
      if (data.content.wait) clearOnOutput.add(c);
      else clearCell(c, book);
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
        const items = cell.outputs || [],
          area = visible && findOutput(cell.id);
        for (let i = 0; i < items.length; i++)
          if (displayIds.get(items[i]) === id) {
            const replacement =
              items[i].output_type === 'execute_result'
                ? { ...items[i], data: item.data, metadata: item.metadata }
                : item;
            displayIds.set(replacement, id);
            items[i] = replacement;
            const previous = area?.children[i];
            if (previous) {
              widgetUI?.release(previous);
              previous.replaceWith(outputBlock(replacement));
            }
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
  const focused = () => latestMeta.robots?.find((r) => r.id === selected);
  function leaveRobot() {
    const active = topbar?.picker?.active;
    create?.leaveTeleop();
    if (active) elements.ui.toast(msg.createMode.teleopEnded(selected));
  }
  function focusRobot(id) {
    if (id !== selected) {
      cancelPlacement?.();
      leaveRobot();
    }
    selected = id;
    create?.sync();
    custom?.select(id);
    if (id) control({ type: 'select-robot', id });
    const info = focused();
    frameMeta = info && { ...latestMeta, ...info, grippers: info.end_effector === 'gripper' };
    topbar.instances(latestMeta.robots, selected);
    setEffector(info?.effector ?? 'gripper');
    cameraUI?.refresh();
  }
  function locked(id) {
    return owners.has(id) || !canChangeEffector(latestFrame?.status.robots?.[id]);
  }
  function place(id, camera) {
    if (!canControl()) return elements.ui.toast(msg.studio.busy);
    cancelPlacement?.();
    create?.leaveTeleop();
    forceInput?.cancel();
    const pose = camera
      ? cameraPlacement(camera, cameraUI.previewPose, cameraNodes.edit)
      : robotPlacement(custom.placement(id, latestFrame.poses), id, applyEdit);
    beginPlacement(pose);
  }
  function beginPlacement(pose) {
    objects?.select(null);
    cancelPlacement = editPlacement(
      stage,
      pose,
      () => {
        cancelPlacement = null;
        updateInputs();
      },
      elements.ui.toast,
    );
    updateInputs();
  }
  async function applyObject(changes) {
    if (!canControl()) throw Error(msg.studio.busy);
    project.validate(changes);
    const files = new Map(project.files);
    const before = new Map([...changes.keys()].map((path) => [path, files.get(path)]));
    for (const [file, content] of changes) files.set(file, content);
    const config = await prepareScene({ files }, JSON.parse(files.get(sceneManifest)).objects);
    if (!canControl() || [...before].some(([path, value]) => value !== project.files.get(path)))
      throw Error(msg.studio.busy);
    resetting = true;
    try {
      await sendLab({ action: 'apply', ...config, preserve: true });
      project.apply(changes, 'user');
    } finally {
      resetting = false;
      setBusy(false);
    }
  }
  async function applyEdit(edit) {
    const robot = latestMeta.robots.find((r) => r.id === edit.id);
    const changing =
      robot &&
      ((edit.model && edit.model !== robot.model) || (edit.effector && edit.effector !== robot.effector));
    if (changing && locked(edit.id)) throw Error(msg.kernel.controlActive);
    if (!canControl()) throw Error(msg.studio.busy);
    const { config, source } = await prepareEdit(edit);
    const id =
      edit.action === 'add'
        ? config.robots.at(-1).id
        : edit.action === 'edit' && selected === edit.id
          ? (edit.name ?? selected)
          : selected;
    if (!canControl() || (changing && locked(edit.id))) throw Error(msg.studio.busy);
    leaveRobot();
    resetting = true;
    try {
      await sendLab({ action: 'apply', ...config, preserve: true });
      project.write(sceneManifest, source);
      entry.config = JSON.parse(source);
      cameraNodes.refresh();
      if (id && latestMeta.robots.some((r) => r.id === id)) focusRobot(id);
    } finally {
      resetting = false;
      setBusy(false);
    }
  }
  async function prepareEdit(edit, bounds) {
    if (backend !== 'sim' || switching || disposed) throw Error('Requires SIM');
    const files = new Map(project.files);
    if (!bounds && edit.action === 'add' && !edit.pos) bounds = await lab({ action: 'placement' });
    const settings = editLayout(JSON.parse(files.get(sceneManifest)), edit, bounds);
    const source = JSON.stringify(settings, null, 2);
    project.validate(new Map([[sceneManifest, source]]));
    files.set(sceneManifest, source);
    const config = await prepareScene({ files }, settings.objects);
    return { source, config };
  }
  async function startScene(present) {
    if (backend !== 'sim' || disposed || switching || resetting || !loaded) return;
    const manifest = project.files.get(sceneManifest);
    if (manifest != null) {
      const route = workerRoute;
      const current = () => !disposed && workerRoute === route && loaded && resetting;
      resetting = true;
      setBusy(false);
      try {
        const { config: settings } = configuredEntry(page.entry, manifest);
        const config = sceneLoaded ? null : await prepareScene(project, settings.objects);
        sceneLoaded = false;
        if (!current()) return;
        const result = config && (await sendLab({ action: 'apply', ...config }));
        if (!current()) return;
        refreshHome(settings);
        const file = settings.visual;
        if (file && !config && layer?.matches(file)) {
          layer.bind(visual);
          layer.update(latestFrame.poses);
        } else if (file && current()) {
          const { bodies } = result ?? (await sendLab({ action: 'inspect' }));
          const next = await visualLayer(project, file, bodies);
          if (current()) setLayer(next);
          else next.dispose();
        } else if (current() && layer) setLayer(null);
        if (present && current()) await present();
      } catch (error) {
        if (!current()) return;
        send('suspend');
        resetting = false;
        setSceneError(error.message);
        setBusy(false);
        return { error: error.message };
      }
      if (!current()) return;
      resetting = false;
      setBusy(false);
    }
    send('activate');
    const startup = await run(
      notebook.cells.filter((c) => c.cell_type === 'code' && hasCellDirective(c, 'run_on_startup')),
    );
    if (startup && !startup.success) return { error: startup.reason || startup.output || 'Startup failed' };
    return { reloaded: true, scene: project.id };
  }
  function runAll(owner) {
    const code = notebook.cells.filter((c) => c.cell_type === 'code');
    const cells = code.filter((c) => !hasCellDirective(c, 'skip_run_all'));
    return run(cells, { owner, batch: true, restart: cells.length === code.length });
  }
  function cancelRecovery() {
    clearTimeout(stopTimer);
    overdue = false;
  }
  function taskChanged() {
    if (!overdue || tasks.busy) return updateReset();
    overdue = false;
    execution.finish(false, 'Interrupted');
    loaded = false;
    finishCells('stopped');
    setBusy(false);
    resetWidgets();
    if (backend === 'real') setBackend('real', true);
    else runtime.restart();
    setStatus(msg.notebook.restarting);
  }
  function stop() {
    follow?.cancel();
    if (!busy && !widgetRunning) return;
    permission.end();
    releaseSession('workspace', true);
    if (widgetRunning) return runtime.stop('release-control');
    runtime.stop();
    setStatus(msg.common.stopping);
    forceInput?.cancel();
    cancelRecovery();
    stopTimer = setTimeout(() => {
      overdue = true;
      taskChanged();
    }, 800);
  }
  function run(
    cells,
    { batch = false, restart = false, owner = 'user', name, fast = false, javascript, args, onOutput } = {},
  ) {
    if (!cells.length || switching || resetting || reloading || disposed) return;
    if (sceneError) return { success: false, reason: sceneError };
    if (!loaded) {
      setStatus(msg.notebook.preparing);
      return;
    }
    if (busy || widgetRunning) return;
    cancelPlacement?.();
    follow?.cancel();
    if (restart) {
      clearOutputs();
      resetWidgets();
    } else if (!name) for (const c of cells) clearCell(c);
    executing = name ? undefined : notebook;
    setBusy(true);
    if (javascript) setStatus(msg.notebook.runningJavaScript);
    if (batch && !elements.detail.hidden) follow?.start();
    const { changes, done } = execution.begin(owner, name, { javascript, onOutput });
    if (backend === 'real') {
      if (owner === 'agent') {
        const chat = turns();
        permission.set(chat.binding ? 'ask' : tasks.permissionFor(chat).mode);
      }
      permission.begin(owner, cells.map((c) => sourceText(c.source)).join('\n\n'), paired);
    }
    send('run', {
      changes,
      javascript,
      args,
      notebook: !name,
      fast,
      cells: cells.map((c) => ({ id: c.id, source: sourceText(c.source) })),
      restart,
    });
    return done;
  }
  async function exportNotebook(path) {
    if (!books.has(path)) return;
    const exported = structuredClone(books.get(path));
    exported.metadata.kernelspec ??= { display_name: 'Python 3', language: 'python', name: 'python3' };
    if (
      !exported.cells.some((c) => c.id === 'metalbrew-execution-environment') &&
      exported.cells.some((c) => c.cell_type === 'code' && /\b__(?:SIM|REAL)__\b/.test(sourceText(c.source)))
    ) {
      exported.cells.unshift({
        cell_type: 'code',
        id: 'metalbrew-execution-environment',
        metadata: {},
        outputs: [],
        execution_count: null,
        source: environmentSource,
      });
    }
    const widgets = await widgetUI?.get_state({ drop_defaults: true });
    if (widgets && Object.keys(widgets.state).length)
      exported.metadata.widgets = { [widgetStateMime]: widgets };
    for (const c of exported.cells)
      for (const item of c.outputs || []) {
        const id = item.data?.[widgetViewMime]?.model_id;
        if (id && !Object.hasOwn(widgets?.state || {}, id)) delete item.data[widgetViewMime];
      }
    return JSON.stringify(exported, null, 2);
  }
  function renderFrame(frame, updatePanel = true) {
    const drawing = visual.update(frame, false, latestMeta.visualBodies);
    custom?.update(frame.poses);
    objects?.update();
    if (updatePanel) guide?.update(frame.status, frame.reset);
    if (frameMeta && frame.selected === selected) onFrame(frame, frameMeta);
    return drawing;
  }
  function refreshHome(settings, preview) {
    const source = project.files.get(homePath(settings, locale));
    const css = project.files.get('scene/ui/panel.css');
    if (guide && source === homeSource && css === homeStyle) return;
    if (preview?.guide && preview.source === source && preview.css === css) {
      guide = preview.guide;
      guide.activate(page.files, control);
    } else {
      preview?.guide?.dispose();
      const next = renderHome(home, entry, source, page.files, css, control, false, guide);
      guide = next;
      next.commit();
    }
    homeStyle = css;
    homeSource = source;
  }
  function changeLanguage() {
    try {
      refreshHome(entry.config);
      if (latestFrame && visual) renderFrame(latestFrame);
    } catch (error) {
      onError(error.message);
    }
  }
  function mount({ interaction, detail, ui, preview }) {
    window.addEventListener('languagechange', changeLanguage);
    elements = { interaction, detail, ui };
    ui.configurePython(python);
    interaction.classList.remove('preparing');
    detail.classList.add('notebook-window');
    home = preview?.node ?? document.createElement('section');
    home.inert = false;
    home.id = 'example-page';
    home.classList.add('glass', 'panel');
    try {
      refreshHome(entry.config, preview);
    } catch (error) {
      guide = renderHome(
        home,
        entry,
        project.base.get(homePath(page.entry.config, locale)),
        page.files,
        project.base.get('scene/ui/panel.css'),
        control,
      );
      onError(error.message);
    }
    const teleop = canTeleop(entry) ? interaction : null;
    interaction.hidden = !teleop;
    topbar = createTopbar({
      interaction,
      resetScene: () => resetScene().then((result) => result?.error && onError(result.error)),
      forceConfig,
      dragEnabled,
      teleop: teleop && {
        ui,
        start(method) {
          cancelPlacement?.();
          const robot = focused();
          if (
            !robot ||
            sceneError ||
            latestFrame.selected !== selected ||
            backend !== 'sim' ||
            switching ||
            resetting ||
            !loaded
          )
            return;
          if (!topbar.picker.active) {
            const status = latestFrame.status.robots[selected];
            if (owners.has(selected) || status?.task)
              return ui.toast(selected + ' · ' + msg.kernel.controlActive);
            if (!['IDLE', 'RUN'].includes(status?.state))
              return ui.toast(selected + ' · ' + msg.createMode.teleopIdle);
          }
          create.showTeleop(method, robot);
          return true;
        },
      },
      display: {
        get meta() {
          return focused() ?? latestMeta;
        },
        get qpos() {
          return latestFrame.qpos;
        },
        preview: wristCameras.preview,
      },
      control(message) {
        if (message.type === 'stop-controller') {
          const id = backend === 'real' ? remote?.id : selected;
          const session = owners.get(id);
          if (session) releaseRobot(id, session);
          else if (backend === 'sim') create?.leaveTeleop();
          return;
        }
        if (message.type === 'task-stop') return exitRobot(backend === 'real' ? remote?.id : selected);
        control(message);
      },
      onLayout(panel) {
        if (disposed) return;
        return editRobots(
          panel,
          () => ({
            settings: JSON.parse(project.files.get(sceneManifest)),
            selected,
            locked,
            real: backend === 'real',
            remote: remote?.id,
            devices: paired.map(realRobot),
          }),
          selectRobot,
          applyEdit,
          ui,
          (id) => custom?.highlight(id),
          (id) => place(id),
          robotPanel && {
            add: robotPanel.addDevice,
            disconnect(id) {
              return paired.find((d) => d.id === id)?.connection.disconnect();
            },
          },
        );
      },
      onEffector(name) {
        return changeEffector(name)
          .then(() => topbar.refreshLayout())
          .catch((error) => ui.toast(error.message));
      },
      cameras: true,
      onDrag(enabled, strength) {
        dragEnabled = enabled;
        forceStrength = strength;
        updateInputs();
      },
    });

    cameraUI = cameraPanel({
      menu: topbar.cameraMenu,
      placeCamera: (node) => place(node.id, node),
      nodes: cameraNodes,
      stage,
      wristCameras,
      ui,
      mode: () => backend,
      selected: () => (backend === 'real' ? remote?.id : selected),
      robots: (mode) => (mode === 'real' ? paired.map(realRobot) : latestMeta.robots),
      count: topbar.cameraCount,
      connect: sim2real ? (popup, trigger) => robotPanel.addDevice(popup, trigger) : null,
    });
    focusRobot(selected);
    wristCameras.setReady(true);
    const realNotice = sim2real
      ? `<div class="notebook-real-notice" inert><div><div><span class="icon">${glyph(Info, 17)}</span><span>${msg.notebook.confirmPrefix} <strong data-real-id></strong>${msg.notebook.confirmSuffix}</span><button type="button" data-nb="dismiss-real">OK</button></div></div></div>`
      : '';
    const parameterNotice = `<div class="cell-parameter-notice" inert><div><div class="cell-parameter-notice-body">
      <span class="icon" aria-hidden="true">${glyph(Info, 17)}</span><span role="status">${msg.notebook.changed}</span>
      <button type="button" data-nb="run-cell">${msg.notebook.rerun}</button>
    </div></div></div>`;
    detail.innerHTML = `<header class="notebook-toolbar"><div class="notebook-window-actions"><div class="notebook-execution">${button('run-all', msg.notebook.runAll, Play, 'notebook-traffic green')}<div class="notebook-running" aria-hidden="true" inert><span class="notebook-running-label">${msg.notebook.runningPython}</span><button type="button" data-nb="stop" class="danger-action" aria-label="${msg.notebook.stopExecution}">${glyph(Square, 14, { theme: 'filled' })}<span>${msg.notebook.stop}</span></button></div></div>${button('download', msg.createMode.exportWorkspace, Download, 'notebook-traffic yellow')}${button('reset', msg.createMode.resetWorkspace, Refresh, 'notebook-traffic red')}<div class="workspace-robots"></div></div></header>${realNotice}<div class="notebook-status" role="status"></div><div class="cr-document-scroll"><div class="notebook-document"></div></div>`;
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
      const markParamsModified = () => {
        notice.inert = false;
      };
      const updateForm = () => {
        const directives = notebookDirectives(sourceText(c.source));
        const title = row.querySelector('.cell-label');
        title.textContent = directives.title;
        title.hidden = !directives.title;
        renderSourceForm(form, editor, directives, renderMarkdown, markParamsModified);
      };
      const editor = createPythonEditor({
        parent: row.querySelector('.cell-editor'),
        source: sourceText(c.source),
        label: msg.notebook.code(info.title),
        extensions: [
          Prec.high(
            keymap.of([
              ...searchKeymap,
              {
                key: 'Shift-Enter',
                run() {
                  run([c]);
                  return true;
                },
              },
            ]),
          ),
          notebookCompletion,
          environmentStyle.of(notebookBackend.of(backend)),
          environmentHighlight(),
        ],
        change(value) {
          c.source = value;
          updateForm();
          if (!applying) project.write(project.book, documentSource(notebook), 'editor');
        },
        measure() {
          if (!disposed) updateFold(c.id);
        },
      });
      updateForm();
      if (c.outputs.length) {
        const output = row.querySelector('.cell-result');
        output.hidden = false;
        for (const item of c.outputs) output.append(outputBlock(item));
      }
      row.querySelector('[data-nb="run-cell"]').disabled = busy || !loaded || !!sceneError;
      row.querySelector('.cell-output').inert = busy;
      editors.set(c.id, editor);
      foldObserver.observe(editor.dom);
      updateFold(c.id);
    }
    function reconcile(cells, origin) {
      applying = true;
      const rows = new Map([...doc.children].map((row) => [row.dataset.cell || row.dataset.markdown, row]));
      const types = new Map(cells.map((c) => [c.id, c.cell_type]));
      for (const [id, row] of rows) {
        if (types.get(id) === cellsById.get(id)?.cell_type && origin !== 'reset') continue;
        rows.delete(id);
        const editor = editors.get(id);
        if (editor) {
          foldObserver.unobserve(editor.dom);
          editor.destroy();
          editors.delete(id);
        }
        clearTimeout(cellStates.get(id)?.timer);
        cellStates.delete(id);
        widgetUI?.release(row);
        row.remove();
        cellsById.delete(id);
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
            if (editor)
              editor.dispatch({
                changes: { from: 0, to: editor.state.doc.length, insert: sourceText(next.source) },
              });
            else {
              c.source = next.source;
              if (origin !== 'markdown') row.innerHTML = renderMarkdown(sourceText(c.source));
            }
          }
        }
        c.metadata = next.metadata || {};
        return c;
      });
      applying = false;
    }
    reconcile(notebook.cells);
    unsubscribe = project.subscribe((changes, origin, move) => {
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
      if (action === 'dismiss-real') {
        remoteNotice = false;
        updateEnvironment();
      } else if (action === 'stop') stop();
      else if (action === 'run-cell') run([cellsById.get(id)]);
      else if (action === 'toggle-cell') {
        const c = cellsById.get(id);
        folds.set(id, !(folds.get(id) ?? c.metadata?.metalbrew?.collapsed));
        updateFold(id);
      } else if (action === 'copy-cell') {
        const text = editors.get(id).state.doc.toString();
        try {
          await copyText(text);
          const copy = event.target.closest('[data-nb]');
          copy.innerHTML = glyph(Check, 18) + '<span>' + msg.notebook.copied + '</span>';
          clearTimeout(copy.feedbackTimer);
          copy.feedbackTimer = setTimeout(() => {
            copy.innerHTML = glyph(Copy, 18) + '<span>' + msg.notebook.copy + '</span>';
          }, 1400);
        } catch {
          setStatus(msg.notebook.copyFailed);
        }
      } else if (action === 'download') {
        try {
          await downloadWorkspace(project, exportNotebook);
        } catch (error) {
          onError(error.message);
        }
      } else if (action === 'reset' && !busy) {
        if (
          !(await ask(
            msg.createMode.resetWorkspace,
            msg.createMode.resetHint,
            msg.createMode.resetWorkspace,
          )) ||
          disposed ||
          busy
        )
          return;
        follow.cancel();
        project.reset();
        try {
          clearCapabilities(project);
        } catch (error) {
          ui.toast(error.message);
        }
        execution.reset();
        create.reset();
        return reloadWorkspace(project.id, reload);
      }
    };
    imagePreview = createImagePreview(detail, () => follow.cancel());
    objects = objectControls(
      stage,
      project,
      () => latestMeta,
      () => visual,
      {
        toast: ui.toast,
        apply: applyObject,
        origin: (body) => bodyPose(latestFrame.poses, body),
        move: (body, pose) => lab({ action: 'move_object', body, pose }),
        async hold() {
          if (!canControl() || cancelPlacement) throw Error(msg.studio.busy);
          create?.leaveTeleop();
          forceInput.cancel();
          const { resume } = await lab({ action: 'hold_object' });
          return () => {
            if (!disposed && resume && backend === 'sim') send('activate');
          };
        },
        place: beginPlacement,
      },
    );
    forceInput = createForceInput(
      stage,
      () => visual,
      (value) => send('drag', { value }),
      {
        bodyId(body) {
          const id = Number(body.name.slice(5));
          if (visual.added?.get(id) === body) return id;
          return latestMeta.visualBodies[id];
        },
        objects,
        allows: (body, id) => dragEnabled && body.visible && latestMeta.movable?.[id],
      },
    );
    if (sim2real) {
      robotPanel = createRobotPanel({
        interaction: home,
        host: topbar,
        change: syncRemote,
        state: remoteState,
        statusChanged: refreshControl,
        hasCamera,
        switchMode: (real) => setBackend(real ? 'real' : 'sim'),
        control(event, device) {
          const route = routes.get(device);
          route?.port.postMessage({ type: 'remote-control', event });
          if (route) {
            const session = route.session ?? owners.get(device.id);
            interruptControl(session, device.id + ' · ' + (event.error || event.event), event.event);
            releaseRemote(route)?.catch(onError);
          }
        },
      });
      document.addEventListener('visibilitychange', visibility);
      updateEnvironment();
    }
    create = createSidebar({
      project,
      execution,
      home,
      teleop,
      interaction,
      detail,
      ui,
      editors,
      entry,
      exportNotebook,
      permissionFor: tasks.permissionFor,
      stage,
      picker: topbar.picker,
      setTeleop(method, robot) {
        if (!method) ui.endTeleop();
        control({ type: 'teleop', enabled: !!method, ik: topbar.picker.ik });
        if (method) ui.startTeleop(method, robot, create.leaveTeleop);
      },
      async importProject(files) {
        if (!canControl()) throw Error(msg.studio.busy);
        installWorkspace(project.id, files);
        return reloadWorkspace(project.id, reload);
      },
      roster: () => roster(true),
      cameraNodes,
      cameraPreviews: {
        toggle: wristCameras.toggleSource,
        showing: wristCameras.showing,
        selected: wristCameras.selectedPreview,
      },
      openConnection: robotPanel?.open,
      workspaceSettings({ drag, strength, horizon, camera, visible = true } = {}) {
        if (drag != null || strength != null) {
          if (backend !== 'sim') throw Error('Requires SIM');
          topbar.setForce(drag ?? dragEnabled, strength ?? forceStrength);
        }
        if (horizon != null) wristCameras.setLevel(horizon);
        if (camera != null) wristCameras.toggle(camera, visible);
        return {
          drag: dragEnabled,
          strength: forceStrength,
          horizon: wristCameras.level,
          feeds: wristCameras.feeds,
        };
      },
      selectRobot,
      status() {
        const { sim, real } = roster();
        const physical = backend === 'real';
        const robots = physical ? real : sim;
        const id = physical ? remote?.id : selected;
        const robot = robots.find((r) => r.id === id);
        return {
          backend: switching || backend,
          busy,
          switching: !!switching,
          ready: !disposed && loaded && !resetting && !reloading && !sceneError,
          robots,
          selected: id,
          available: { sim: sim.map((r) => r.id), real: real.map((r) => r.id) },
          config: entry.config,
          robot: robot?.model,
          device: robot?.deviceId,
          permission: permission.mode,
          notebook: project.book,
          joints: (physical ? remote?.info.joints : focused()?.joints) ?? [],
          simulation: physical || sceneError ? undefined : latestFrame?.status,
          sceneError: sceneError || undefined,
          cameras: robot?.cameras ?? [],
        };
      },
      beginAgentTask(signal, chat, live) {
        if (sceneError && chat.binding) throw Error(sceneError);
        cancelPlacement?.();
        return tasks.begin(signal, chat, live, signal === live.localSignal ? 'local' : 'agent');
      },
      endAgentTask: tasks.end,
      vision,
      runAll,
      runCell: (id, owner) => run([cellsById.get(id)], { owner }),
      runCode: (source, name = 'script.py', owner, fast, onOutput) =>
        run([{ id: 'script', source }], { owner, name, fast, onOutput }),
      runJavaScript: (source, name = 'script.js', owner, args, onOutput) =>
        run([{ id: 'script', source }], { owner, name, javascript: true, args, onOutput }),
      lab,
      sceneCommand: page.sceneCommand,
      getVisual: () => visual,
      getLayer: () => layer,
      setLayer,
      stop,
      resetScene,
      changeEffector,
    });
    topbar.frame(latestFrame.status, ui.observeSimulation(latestFrame.status));
    setBusy(false);
  }
  let cancelReload;
  async function prepareReload() {
    await validateScripts(project.files, page.physics.scripts);
    const next = await loadProject(entry, resource, { current: project, previous: page });
    const { config } = next.entry;
    const html = project.files.get(homePath(config, locale));
    const current = () =>
      canReset() &&
      html === project.files.get(homePath(config, locale)) &&
      !next.needsReload(true) &&
      sameConfig(config, JSON.parse(project.files.get(sceneManifest)));
    const changes = reloadPlan(page, next);
    const first = Promise.withResolvers();
    const abort = Promise.withResolvers();
    let initial, environment, panel, worker, display, releaseVisual;
    const staging = {
      error: abort.reject,
      message(data) {
        if (data.type === 'environment') environment = data;
        if (data.type === 'loaded') initial = data;
        if (data.type === 'snapshot' && initial) first.resolve(data);
        if (data.type === 'error' || data.type === 'scene-error') abort.reject(Error(data.message));
      },
    };
    let timeout;
    try {
      if (!current()) throw Error('Scene changed during reload');
      if (canTeleop(entry) !== canTeleop(next.entry) || !sameConfig(entry.config.panels, config.panels))
        return reload();
      if (changes.panel || html !== homeSource || next.css !== homeStyle)
        panel = renderHome(home, next.entry, html, next.files, next.css, control, false, guide);
      worker = createRuntime(next);
      runtime.disconnect(generation);
      worker.connect(generation, staging, project.files);
      display = changes.visual
        ? prepareVisual(next)
        : visual.prepareRobots(next.physics.robots).then(() => visual);
      cancelReload = () => abort.reject(Error('Scene changed during reload'));
      timeout = setTimeout(() => abort.reject(Error('Simulation startup timed out')), 30000);
      const status = panel && first.promise.then((frame) => panel.prepare(frame.status));
      const [frame, model] = await Promise.race([
        Promise.all([first.promise, display, panel?.ready, status]),
        abort.promise,
      ]);
      if (!current()) throw Error('Scene changed during reload');

      cancelRecovery();
      tasks.dispose(false);
      releaseSession('workspace');
      owners.clear();
      follow.cancel();
      clearLab(
        'Scene reset',
        model === visual && next.assembly === mountedAssembly,
        next.entry.config.visual,
      );
      vision.reset();
      resetWidgets();
      clearOutputs();
      execution.reset();
      create.renew(next.sceneCommand);
      page.disposeModules();
      const cameraChanged = !sameConfig(page.camera.camera, next.camera.camera);
      page = next;
      entry.config = next.entry.config;
      runtime = worker;
      Object.assign(staging, handlers);
      latestMeta = initial.meta;
      latestFrame = frame;
      sceneLoaded = true;
      selected = initial.selected;
      setSceneError('');
      if (panel) {
        guide = panel;
        homeSource = html;
        homeStyle = next.css;
        guide.commit();
      }
      releaseVisual = replaceVisual(next, model, cameraChanged);
      visual = model;
      handlers.message(environment);
      cameraNodes.refresh();
      mountWorld(initial.render, next.assembly);
      await renderFrame({ ...frame, reset: true }, !panel);
      if (disposed || switching) return;
      topbar.frame(frame.status, elements.ui.observeSimulation(frame.status));
      topbar.refreshLayout();
      stage.update();
      reloading = false;
      return await startScene(async () => {
        await stage.present();
        releaseVisual?.();
        releaseVisual = null;
      });
    } catch (error) {
      if (page === next && !switching && !disposed) {
        setSceneError(error.message);
        setBusy(false);
      }
      throw error;
    } finally {
      clearTimeout(timeout);
      cancelReload = null;
      releaseVisual?.();
      if (page !== next) {
        next.disposeModules();
        panel?.dispose();
        worker?.dispose();
        if (changes.visual && display)
          void display.then(
            (result) => result.dispose(),
            () => {},
          );
        if (worker && !disposed && !switching) {
          loaded = false;
          execution.reset();
          resetWidgets();
          runtime.connect(generation, handlers, project.files);
        }
      }
    }
  }
  async function changeEffector(name) {
    if (focused()?.model !== 'semi_lv1') throw Error('Unavailable end effector');
    if (page.needsReload()) throw Error(msg.createMode.reloadRequired);
    await applyEdit({ action: 'edit', id: selected, effector: name });
    return { effector: name };
  }
  function updateReset() {
    if (topbar) topbar.reset.disabled = reloading || !canReset();
  }
  function canControl() {
    return !sceneError && !reloading && canReset();
  }
  function canReset() {
    return !disposed && loaded && !busy && !tasks.busy && !switching && !resetting && backend === 'sim';
  }
  function resetScene() {
    if (reloading || !canReset()) return Promise.resolve({ error: 'Requires idle SIM' });
    cancelPlacement?.();
    create?.leaveTeleop();
    return reloadWorkspace(project.id, async () => {
      const original = runtime;
      reloading = true;
      forceInput?.cancel();
      showReset(true);
      updateInputs();
      updateReset();
      topbar?.reset.setAttribute('aria-busy', 'true');
      send('suspend');
      try {
        return await prepareReload();
      } finally {
        reloading = false;
        showReset(false);
        if (!disposed) {
          updateInputs();
          topbar?.reset.removeAttribute('aria-busy');
          updateReset();
          if (runtime === original && loaded && !sceneError && backend === 'sim' && !switching)
            send('activate');
        }
      }
    }).catch((error) => ({ error: error.message }));
  }
  function reselect() {
    return backend === 'sim' ? resetScene() : reload();
  }
  function visibility() {
    if (document.hidden && backend === 'real') {
      interruptOwned((session) => interruptControl(session, 'Page hidden during REAL control'));
    }
  }
  function updateInputs() {
    if (!forceInput) return;
    forceInput.enabled =
      !cancelPlacement &&
      !reloading &&
      !sceneError &&
      backend === 'sim' &&
      loaded &&
      !switching &&
      !resetting;
    if (!forceInput.enabled) objects.select(null);
    forceInput.strength = forceStrength;
  }
  function control(message) {
    if (!reloading && backend === 'sim' && !switching && !sceneError) send('control', { message });
  }
  return {
    project,
    ready,
    mount,
    control,
    resetScene,
    reselect,
    enableInputs() {
      updateInputs();
      return startScene();
    },
    attach(model) {
      visual = model;
      mountWorld(initialRender, page.assembly);
      initialRender = null;
      renderFrame(latestFrame);
      visual.setEnvironmentGhosted(backend === 'real', [visual.scene, layer?.root]);
    },
    dispose({ preserveUI = false } = {}) {
      if (reloading) showReset(false);
      cancelReload?.();
      cancelPlacement?.();
      window.removeEventListener('languagechange', changeLanguage);
      unsubscribe?.();
      guide?.dispose();
      page.disposeModules();
      switched?.();
      switched = null;
      cancelRecovery();
      create?.leaveTeleop();
      create?.freeze();
      clearLab('Scene changed');
      tasks.dispose();
      releaseSession('workspace');
      permission.end();
      closeRoutes();
      dismissSceneError?.();
      topbar?.dispose();
      execution.finish(false, 'Scene changed');
      execution.dispose();
      if (!disposed && elements) {
        wristCameras.setReady(false);
        wristCameras.setScene(null);
      }
      follow?.dispose();
      foldObserver.disconnect();
      vision.dispose();
      disposed = true;
      closeRoutes();
      document.removeEventListener('visibilitychange', visibility);
      cameraUI?.dispose();
      cameraNodes.dispose();
      robotPanel?.dispose();
      readyReject(new DOMException(msg.loading.changed, 'AbortError'));
      runtime.disconnect(generation);
      for (const status of cellStates.values()) clearTimeout(status.timer);
      cellStates.clear();
      resetWidgets();
      imagePreview?.dispose();
      forceInput?.dispose();
      visual?.setEnvironmentGhosted(false);
      const releaseUI = () => {
        create?.dispose();
        home?.remove();
        for (const editor of editors.values()) editor.destroy();
        editors.clear();
        if (elements) elements.detail.onclick = null;
      };
      if (preserveUI) return releaseUI;
      releaseUI();
    },
  };
}
