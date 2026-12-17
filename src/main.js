import { motion } from './ui/lite-motion.js';
import { locale, msg } from './locales/index.js';
import { handSkill } from './teleop/hand-skills.js';
import './ui/workspace.css';
import { createUI } from './ui/workspace.js';
import { loadScene, sceneEntry, sceneCategory, scenarios } from './scenes/index.js';
import { loadDemo, demoFor, controllerResources } from './demos/index.js';
import { currentTheme, observeTheme } from './ui/theme.js';
import observer from 'virtual:playground-observer';
import { Downloads, dynamicsResources, scenePhysicsFiles, scenePhysicsGroups, manifest, runtimeResources, scenes, modelResources, resourceIdentity, previewResource } from './scenes/resources.js';
import { environmentIdentity, notebookResources, notebookRuntimeEnvironment, resourceLabels } from './notebook/environment.js';
import { stageStep } from './ui/loading-screen.js';
import { canOpenOnDevice, isTeleopScene, mobileDevice, mobileWorkspace, sheetPlayback, touchInput } from './ui/mobile-layout.js';

const canvas = document.querySelector('#scene');
const sceneView = document.querySelector('#scene-view');
sceneView.style.setProperty('--scene-transition-duration', `${motion.scene.duration}ms`);
let stage, loadModel, wristCameraView, wristCamerasDirty = false;
const idle = new Proxy({}, { get: (_, key) => key === 'scale' ? 1 : () => {} });
let xr = idle, phone = idle, gesture = idle;
let workspaceActive = Boolean(observer), updateWorkspaceURL;
const narrowWorkspace = () => !observer && mobileWorkspace.matches;
const readOnlyDevice = !observer && mobileDevice;
function setWorkspaceURL(name, demo) {
  if (updateWorkspaceURL) { updateWorkspaceURL(name, demo); return; }
  const url = new URL(location.href);
  url.searchParams.set('scene', name);
  if (demo) url.searchParams.set('demo', '1'); else url.searchParams.delete('demo');
  history.replaceState(history.state, '', url);
}
async function ensureStage() {
  if (stage || !workspaceActive) return;
  const [scene, xrModule, phoneModule, { createGestureDesktop }, { createCameraCapture }, { createWristCameraView }] = await Promise.all([
    import('./rendering/stage.js'), import('./teleop/xr.js'), import('./phone/desktop.js'), import('./gesture/desktop.js'), import('./notebook/camera.js'), import('./rendering/wrist-camera-view.js'),
  ]);
  if (stage || !workspaceActive) return;
  stage = scene.createStage(canvas, { afterRender: drawWristCameras, onResize: syncViewInsets });
  syncViewInsets();
  loadModel = (key, downloads, progress) => scene.loadModel(key, downloads, progress, stage.invalidate);
  xr = xrModule.createXR(xrOptions); phone = phoneModule.createPhone(phoneOptions); gesture = createGestureDesktop(gestureOptions);
  stage.captureCamera = createCameraCapture(stage);
  wristCameraView = createWristCameraView(stage, ui.toast);
}
const preview = document.querySelector('#scene-preview');
const fadeCanvas = document.querySelector('#scene-fade');
const fadeContext = fadeCanvas.getContext('2d');
let revealAnimation;
let previewUrl, previewName, previewRequest = 0;
function clearPreview() {
  previewName = null; previewRequest++;
  preview.classList.remove('visible');
  preview.removeAttribute('src');
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
}
function releasePreview() {
  if (!preview.classList.contains('visible') || motion.reduced()) {
    clearPreview();
    return;
  }
  previewName = null;
  const request = ++previewRequest;
  preview.classList.remove('visible');
  const fade = preview.getAnimations().find(({ transitionProperty }) => transitionProperty === 'opacity');
  const clear = () => { if (request === previewRequest) clearPreview(); };
  if (fade) void fade.finished.then(clear, clear);
  else clear();
}
async function preparePreview(name, generation) {
  previewName = name;
  const request = ++previewRequest, key = previewResource(name, currentTheme());
  if (!manifest[key]) return;
  let url;
  try {
    const [bytes] = await downloads.load([key]);
    url = URL.createObjectURL(new Blob([bytes], { type: 'image/webp' }));
    const image = new Image();
    image.src = url;
    await image.decode();
    if (generation !== id || request !== previewRequest) { URL.revokeObjectURL(url); return; }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = url;
    preview.src = url;
    await preview.decode();
    return generation === id && request === previewRequest;
  } catch { if (url && previewUrl !== url) URL.revokeObjectURL(url); }
  finally { downloads.release([key]); }
}
observeTheme(() => { if (previewName) void preparePreview(previewName, id); });
function captureScene() {
  if (!stage) return;
  fadeCanvas.width = canvas.width;
  fadeCanvas.height = canvas.height;
  stage.renderFrame();
  fadeContext.drawImage(canvas, 0, 0);
  if (preview.classList.contains('visible') && preview.naturalWidth) {
    const imageBounds = preview.getBoundingClientRect(), canvasBounds = canvas.getBoundingClientRect();
    const ratio = fadeCanvas.width / canvasBounds.width;
    fadeContext.globalAlpha = Number(getComputedStyle(preview).opacity);
    fadeContext.filter = getComputedStyle(preview).filter;
    fadeContext.drawImage(preview, (imageBounds.left - canvasBounds.left) * ratio, (imageBounds.top - canvasBounds.top) * ratio, imageBounds.width * ratio, imageBounds.height * ratio);
    fadeContext.filter = 'none';
    fadeContext.globalAlpha = 1;
  }
}
function cancelSceneReveal() {
  revealAnimation?.cancel();
  revealAnimation = null;
}

function revealModel(nextVisual, apply = () => {}) {
  const loading = document.body.classList.contains('is-loading');
  apply();
  stage?.setModel(nextVisual?.scene ?? null, { frameCamera: false });
  if (loading) return;
  clearPreview();
  fadeCanvas.style.opacity = '';
  if (document.body.classList.contains('is-switching') && !motion.reduced()) {
    revealAnimation = fadeCanvas.animate([{ opacity: 1 }, { opacity: 0 }], { ...motion.panel, fill: 'backwards' });
    revealAnimation.onfinish = ({ target }) => {
      if (target !== revealAnimation) return;
      revealAnimation = null;
      fadeContext.clearRect(0, 0, fadeCanvas.width, fadeCanvas.height);
    };
  } else fadeContext.clearRect(0, 0, fadeCanvas.width, fadeCanvas.height);
}
let releaseLoading = () => {};
let worker, workerStarted = false, notebookSession, notebookRuntime, roboSession, videoSession;
function ensureWorker() {
  if (worker) return;
  workerStarted = false;
  worker = new Worker(new URL('./simulation/worker.js', import.meta.url), { type: 'module', name: locale });
  worker.onmessage = onWorkerMessage;
  worker.onerror = onWorkerError;
}
function downloadProgress(file) {
  ui.resource(file);
  demoLoading?.resource(file);
}
const downloads = new Downloads(downloadProgress);
let id = 0, current = 'A01_basic', modelName, visual, metadata, targets, snapshot, ready = false;
let demoPlayer = null, demoRequest = null;
let demoSession = null, demoLoading = null;
let grippers = localStorage.getItem('metalbrew.eef') !== 'hand';
let workerWait;
let framePending = false, pendingInputs = {};
let inputQueued = false, unsentInputs = {};
let dynamics = null, dynamicsPanel;

function mountSimulation(session, mount, detail, visual, config) {
  const onError = (error) => { if (dynamics === session) failScene(error); };
  let previous;
  function tick() {
    const now = performance.now();
    try { dynamicsPanel.update(session.advance(Math.min((now - previous) / 1000, 0.05))); }
    catch (error) { onError(error); }
    previous = now;
    stage.invalidate();
  }
  dynamicsPanel = mount(detail, visual, session, {
    config, redraw: stage.invalidate, transitionCamera: stage.transitionCamera,
    observe: ui.observeSimulation, onError,
    setPlaying(playing) {
      previous = performance.now();
      stage.setTick(playing ? tick : null);
    },
  });
}

function disposeDynamics() {
  if (!dynamics) return;
  stage.setTick(null);
  dynamicsPanel?.dispose();
  dynamicsPanel = null;
  dynamics.dispose();
  dynamics = null;
}

function command(type, data = {}) {
  if (type === 'retry') { select(current); return; }
  if (type === 'reset' && roboSession) { void roboSession.resetScene(); return; }
  if (type === 'reset' && notebookSession) { notebookSession.resetScene(); return; }
  if (!ready) return;
  if ((readOnlyDevice || sceneEntry(current)?.teleop === false) && (type === 'hands' || type === 'target')) return;
  if (['reset', 'reset-motion', 'pause'].includes(type)) {
    ui.holdInputs(type !== 'pause' && !data.objectsOnly);
    phone.hold(); xr.hold(); gesture.hold();
    pendingInputs = {}; unsentInputs = {};
  }
  if (type === 'hands' || type === 'target') {
    const key = `${type}-${data.side}`;
    pendingInputs[key] = unsentInputs[key] = { type, ...data };
    if (!inputQueued) {
      inputQueued = true;
      const generation = id;
      queueMicrotask(() => {
        inputQueued = false;
        if (ready && generation === id) worker.postMessage({ type: 'inputs', id, inputs: Object.values(unsentInputs) });
        unsentInputs = {};
      });
    }
    return;
  }
  if (type === 'pause') stage?.setTick(draw);
  worker.postMessage({ type, id, ...data });
}
function moveTarget(side, pose, yaw = null) {
  if (!ready || readOnlyDevice || sceneEntry(current)?.teleop === false) return;
  targets[side] = pose;
  command('target', { side, pose, yaw });
}
function handValues(side, state) {
  if (grippers) return [metadata.hand_limits[side][0][Number(state.grips[side])]];
  return handSkill(side, {
    pinch: Number(state.pinch[side]), wrap: Number(state.wrap[side]), thumb: state.thumbs[side],
  }, metadata.hand_limits[side]);
}
const xrOptions = {
  isGrippers: () => grippers,
  isReady: () => ready,
  target: moveTarget,
  pose: observer?.pose,
  scale: (value, active) => stage.setTeleopScale(value, active),
  hand: (side, values) => command('hands', { side, values }),
  enter(device) { gesture.stop(); ui.enterXR(device); updateHandles(); localStorage.setItem('metalbrew.input', 'vr-setup'); },
  status(state) { ui.xrStatus(state); },
};
const phoneOptions = {
  isActive: () => ui.method === 'phone',
  target: moveTarget,
  grip(side, closed) {
    if (grippers) ui.state.grips[side] = closed;
    else ui.state.wrap[side] = closed;
    command('hands', { side, values: handValues(side, ui.state) });
  },
  enter() { ui.focusInteraction(); },
  exit() { ui.setMethod(null); localStorage.setItem('metalbrew.input', ''); updateHandles(); },
};
const currentTarget = side => targets?.[side];
const gestureOptions = {
  canMove: () => ready && ui.method === 'gesture' && Boolean(metadata) && !document.hidden,
  setActive: (value) => stage?.setPixelRatioLimit(value ? 1 : Infinity),
  currentTarget,
  viewRotation: (result) => stage.viewRotation(result),
  target: moveTarget,
};
const ui = createUI({
  select,
  method(method) { localStorage.setItem('metalbrew.input', method || ''); updateHandles(); },
  command,
  variant(value) { if (!ready || !sceneEntry(current)?.endEffectors || grippers === value) return; grippers = value; localStorage.setItem('metalbrew.eef', value ? 'gripper' : 'hand'); select(current); },
  hand(side, state) { if (ready) command('hands', { side, values: handValues(side, state) }); },
  currentTarget,
  target: moveTarget,
  updateHandles,
  handleMode(mode) { stage?.setHandleMode(mode); },
  loading(value) { stage?.setLoading(value); },
  releasePreview,
  renderXR: (...args) => xr.render(...args),
  stopXR: () => xr.stop(),
  reference: () => xr.reference(),
  xrScale: (value) => value === undefined ? xr.scale : xr.setScale(value),
  xrMapping: (value) => value === undefined ? xr.mapping : xr.setMapping(value),
  renderXRPreview: (container) => xr.mountPreview(container),
  renderPhone: (...args) => phone.render(...args),
  stopPhone: () => phone.stop(),
  renderGesture: (...args) => gesture.render(...args),
  stopGesture: () => gesture.stop(),
  gestureScale: (value) => value === undefined ? gesture.scale : gesture.setScale(value),
  gestureSide: () => gesture.activeSide === 1 ? 1 : 0,
  setGestureSide: (side) => gesture.side(side),
  redrawWristCameras() { wristCamerasDirty = true; stage?.invalidate(); },
  startDemo,
}, { standalone: Boolean(observer) });
const panels = document.querySelector('.right-panels');
const navigation = document.querySelector('.left-panels');
const workspaceRoot = panels.parentElement;
let sheetPosition;
function syncViewInsets() {
  if (document.body.classList.contains('is-create')) {
    const top = 56, bottom = (document.querySelector('.create-environment')?.offsetHeight || 0) + 16;
    const height = Math.max(1, canvas.clientHeight - top - bottom);
    const aspect = sceneEntry(current)?.minViewAspect ?? 1;
    const zoom = Math.min(height, canvas.clientWidth / aspect) / Math.max(1, canvas.clientHeight);
    sceneView.style.setProperty('--scene-preview-height', `${100 * zoom}%`);
    sceneView.style.setProperty('--scene-offset-x', '0px');
    document.body.style.setProperty('--cr-bottom', bottom + 'px');
    stage?.setViewInsets({ top, bottom, zoom });
    return;
  }
  if (narrowWorkspace()) {
    sceneView.style.setProperty('--scene-offset-x', '0px');
    sceneView.style.removeProperty('--scene-preview-height');
    if (!stage) return;
    const { clientWidth: width, clientHeight: height } = canvas;
    const demo = document.body.classList.contains('is-demo');
    const panel = demo ? workspaceRoot.querySelector('.demo-panels') : panels;
    const playback = sheetPlayback(workspaceRoot);
    const panelTop = panel?.getBoundingClientRect().top ?? height * .46;
    const visibleTop = playback ? playback.getBoundingClientRect().top : panelTop;
    let top = visibleTop;
    let fraction = Math.min(1, Math.max(0, (visibleTop / Math.max(1, height) - .46) / .49));
    if (touchInput.matches && sheetPosition) {
      const { half, collapsed } = sheetPosition;
      top = Math.max(visibleTop, half - (panelTop - visibleTop));
      fraction = Math.min(1, Math.max(0, (panelTop - half) / Math.max(1, collapsed - half)));
    }
    const bottom = Math.max(0, height - top);
    const mobileMinAspect = demo ? 1 : (sceneEntry(current)?.mobileMinViewAspect ?? 1);
    const requiredWidth = height * (.82 - .28 * fraction) * mobileMinAspect;
    stage.setViewInsets({ bottom, zoom: Math.min(1, width / requiredWidth) });
    return;
  }
  if (demoPlayer) return;
  const panelStyle = getComputedStyle(panels), navigationStyle = getComputedStyle(navigation);
  const minAspect = sceneEntry(current)?.minViewAspect;
  const insets = minAspect || document.body.classList.contains('is-authoring') ? { left: parseFloat(navigationStyle.left) + parseFloat(navigationStyle.width), right: parseFloat(panelStyle.right) + parseFloat(panelStyle.width) } : null;
  if (minAspect && canvas.clientHeight) {
    const availableWidth = Math.max(1, canvas.clientWidth - insets.left - insets.right);
    insets.zoom = Math.min(1, availableWidth / (canvas.clientHeight * minAspect));
  }
  stage?.setViewInsets(insets);
  sceneView.style.setProperty('--scene-preview-height', `${100 * (insets?.zoom ?? 1)}%`);
  sceneView.style.setProperty('--scene-offset-x', `${insets ? (insets.left - insets.right) / 2 : 0}px`);
}
const layoutObserver = new ResizeObserver(() => { if (!narrowWorkspace() || !touchInput.matches) syncViewInsets(); });
layoutObserver.observe(panels);
layoutObserver.observe(navigation);
workspaceRoot.addEventListener('sheetposition', ({ detail }) => {
  sheetPosition = detail;
  if (narrowWorkspace()) syncViewInsets();
});
window.addEventListener('resize', syncViewInsets);
function updateHandles() {
  const enabled = ready && sceneEntry(current)?.teleop !== false && ui.method === 'mouse';
  if (enabled && ui.state.fullKeyboard) stage.showWristMarkers(visual.bodies, metadata);
  else stage?.setHandles(enabled, targets, moveTarget);
}

function stopInputs() {
  xr.stop(); phone.stop(); gesture.stop();
  pendingInputs = {};
}
function applyDemoFrame(data, key, model) {
  const version = new URL(manifest[modelResources(key)[0]].url).searchParams.get('asset');
  const frame = data.frames[0];
  if (data.modelVersion !== version || frame.poses.length !== model.bodies.length * 7) throw new Error(msg.loading.modelChanged);
  model.update(frame);
}
let selectionRequest = 0;
async function select(name, { demo = null, demoAssets = null, playerModule = null, immediateLoading = false, startup = [] } = {}) {
  const entry = sceneEntry(name);
  if (!entry || !workspaceActive || (!observer && !canOpenOnDevice(name))) { demoAssets?.dispose(); return; }
  const readOnlyTeleop = readOnlyDevice && isTeleopScene(entry);
  const request = ++selectionRequest;
  const needsStage = !stage;
  if (!demo) immediateLoading ||= document.body.classList.contains('workspace-entry');
  const crossCategory = Boolean(current && id > 0 && sceneCategory(current) !== sceneCategory(name));
  const releaseRoboUI = roboSession?.dispose({ preserveUI: true }); roboSession = null;
  const advanced = !!entry.notebook && document.body.classList.contains('is-create');
  const releaseNotebookUI = notebookSession?.dispose({ preserveUI: true }); notebookSession = null;
  const releaseUI = releaseRoboUI || releaseNotebookUI;
  disposeDynamics();
  videoSession?.dispose(); videoSession = null;
  if (!demo) grippers = !entry.endEffectors || localStorage.getItem('metalbrew.eef') !== 'hand';
  const notebookEntry = entry.notebook;
  if (!notebookEntry || notebookRuntime?.identity !== environmentIdentity(notebookRuntimeEnvironment(notebookEntry))) { notebookRuntime?.dispose(); notebookRuntime = null; }
  const key = demo?.model ?? (entry.preview || entry.endEffectors?.[grippers ? 'gripper' : 'hand'] || name);
  const retainedVisual = visual && modelName && scenes[key] && resourceIdentity(modelResources(modelName)) === resourceIdentity(modelResources(key)) ? visual : null;
  downloads.cancel();
  demoRequest?.abort(); demoRequest = null;
  demoSession?.reject?.(new DOMException(msg.loading.changed, 'AbortError')); demoSession = null;
  demoPlayer?.dispose(); demoPlayer = null;
  if (!demo) { demoLoading = null; ui.endDemo(); }
  current = name;
  if (entry.teleop === false || entry.notebook || demo) stopInputs();
  const loadingStarted = performance.now();
  const generation = ++id;
  const modelProgress = demo ? undefined : (status) => { if (generation === id) ui.progress('model', status); };
  let preparing = true;
  if (!immediateLoading) document.body.classList.remove('is-loading', 'workspace-entry');
  const switching = !demo && !immediateLoading;
  document.body.classList.toggle('is-switching', switching);
  cancelSceneReveal();
  if (switching) {
    captureScene();
    fadeCanvas.style.opacity = '1';
  } else fadeCanvas.style.opacity = '';
  ui.cancelLoadingExit();
  function showPreview(available) {
    if (!available || generation !== id || !preparing) return;
    preview.getBoundingClientRect();
    preview.classList.add('visible');
  }
  function prepareView(key) {
    if (key) stage.setCamera(scenes[key].camera);
    if (immediateLoading) {
      ui.prepareSceneLayout(name);
      syncViewInsets();
      return;
    }
    const placeholder = retainedVisual || !key ? Promise.resolve(false) : preparePreview(key, generation);
    const showLoading = () => {
      if (generation !== id || !preparing) return;
      fadeCanvas.style.opacity = '';
      ui.showLoading();
      document.body.classList.remove('is-switching');
      ui.prepareSceneLayout(name);
      syncViewInsets();
      void placeholder.then(showPreview);
    };
    if (crossCategory) showLoading();
    else setTimeout(showLoading, Math.max(0, motion.loadingDelay - (performance.now() - loadingStarted)));
  }
  function beginLoading(key, components = [], workerLabel) {
    const previewKey = key && !immediateLoading && previewResource(key, currentTheme());
    ui.loading([
      ...startup,
      { id: 'scene', label: msg.loading.interface, resources: [] },
      ...(workerLabel ? [{ id: 'worker', label: workerLabel, resources: [] }] : []),
      ...(key ? [{ id: 'model', label: msg.loading.model, resources: retainedVisual ? [] : [...modelResources(key), ...(manifest[previewKey] ? [previewKey] : [])] }] : []),
      ...components,
      { id: 'ready', label: msg.loading.ready, resources: [] },
    ], immediateLoading);
    void Promise.all([panel, authoringModule]).then(() => { if (generation === id) ui.progress('scene', 'done'); }, () => {});
    prepareView(key);
  }
  function enterScene(nextVisual, key, commitPanel, apply = () => {}, interactive = false) {
    if (generation !== id) return false;
    preparing = false;
    commitPanel();
    syncViewInsets();
    revealModel(nextVisual, apply);
    if (generation !== id) return false;
    visual = nextVisual; modelName = key;
    ui.loaded(interactive);
    return true;
  }
  ready = false;
  ui.holdInputs();
  ui.wristCameras.setScene(null);
  phone.setScene(null, null);
  gesture.hold(); xr.setScene(null, null);
  stage?.setTick(null);
  stage?.setHandles(false);
  stage?.setModel(null);
  releaseLoading();
  clearPreview();
  if (immediateLoading) {
    document.body.classList.add('workspace-entry');
    if (scenes[key] && !retainedVisual) void preparePreview(key, generation).then(showPreview);
  }
  if (!retainedVisual) {
    visual?.dispose();
    visual = null;
    modelName = null;
  }
  metadata = null;
  targets = null;
  snapshot = null;
  framePending = false;
  pendingInputs = {};
  let pendingVisual, failed = false;
  const discardVisual = () => { if (pendingVisual !== visual) pendingVisual?.dispose(); pendingVisual = null; };
  releaseLoading = discardVisual;
  function cancelPreparation() {
    preparing = false; failed = true; discardVisual();
  }
  async function prepareVisual(key) {
    const model = retainedVisual || await loadModel(key, downloads, modelProgress);
    if (failed || generation !== id) {
      if (!retainedVisual) model.dispose();
      throw new DOMException(msg.loading.changed, 'AbortError');
    }
    pendingVisual = model;
    modelProgress?.('done');
    return model;
  }
  if (needsStage) {
    if (!demo && immediateLoading) ui.loadingPhase([...startup, stageStep]);
    try { await ensureStage(); }
    catch (error) {
      releaseUI?.(); demoAssets?.dispose();
      if (request === selectionRequest) failScene(error);
      return;
    }
    if (request !== selectionRequest) { releaseUI?.(); demoAssets?.dispose(); return; }
    startup = [...startup, { ...stageStep, value: 1 }];
  }
  const scenario = scenarios.find((item) => item.id === name);
  const sceneModule = scenario || entry.studio || entry.notebook || entry.automation || entry.videoImitation || entry.simulationDemo ? loadScene(name) : null;
  const panel = ui.select(name, releaseUI, scenario, sceneModule);
  const authoringModule = entry.studio ? entry.loadStudio() : entry.notebook ? import('./notebook/index.js') : null;
  setWorkspaceURL(name, Boolean(demo));
  workerWait?.reject(new DOMException(msg.loading.changed, 'AbortError'));
  workerWait = null;
  if (entry.studio || entry.notebook) {
    worker?.postMessage({ type: 'stop', id });
    const studio = entry.studio;
    const modelId = studio ? key : entry.preview;
    const environment = studio ?? notebookRuntimeEnvironment(entry.notebook);
    const resources = notebookResources(environment);
    const steps = Object.entries(studio ? { simulation: resources.simulation } : resources).map(([id, resources]) => ({ id, label: resourceLabels[id] || id, resources }));
    if (!studio) beginLoading(modelId, steps, 'Notebook Worker');
    try {
      const [module, page] = await Promise.all([authoringModule, sceneModule]);
      if (generation !== id) return;
      const options = { page, stage, generation, resource: downloadProgress, progress: ui.progress, onError: ui.toast };
      let client;
      if (studio) {
        beginLoading(modelId, steps, msg.loading.generator);
        client = module.createStudio({ ...options, environment: studio });
      } else {
        notebookRuntime ??= module.createNotebookRuntime(entry.notebook);
        client = module.createNotebook({ ...options, wristCameras: ui.wristCameras, runtime: notebookRuntime, sim2real: observer ? null : entry.sim2real, canCreate: !observer && !mobileDevice, advanced, syncViewInsets });
      }
      notebookSession = client;
      const [nextVisual, , commitPanel] = await Promise.all([prepareVisual(modelId), client.ready, panel]);
      if (generation !== id) { client.dispose(); return; }
      const mountPanel = () => commitPanel(() => client.mount(ui.authoringPanels()));
      if (!enterScene(nextVisual, modelId, mountPanel, () => client.attach(nextVisual))) return;
      pendingVisual = null;
      client.enableInputs?.();
    } catch (error) {
      cancelPreparation();
      if (generation === id) { notebookSession?.dispose(); notebookSession = null; failScene(error); }
    }
    return;
  }
  if (entry.simulationDemo) {
    worker?.postMessage({ type: 'stop', id });
    beginLoading(key, [{ id: 'dynamics', label: msg.loading.dynamics, resources: dynamicsResources(key) }]);
    let client;
    try {
      const physics = sceneModule.then(async (module) => {
        if (generation !== id || failed) return;
        const session = await module.prepareDynamics(downloads, key);
        if (generation !== id || failed) { session.dispose(); return; }
        client = session;
        ui.progress('dynamics', 'done');
      });
      const [nextVisual, commitPanel, module] = await Promise.all([prepareVisual(key), panel, sceneModule, physics]);
      if (generation !== id) return;
      client.attach(nextVisual);
      if (!enterScene(nextVisual, key, () => commitPanel((detail) => {
        dynamics = client;
        client = null;
        ui.configureSimulation(dynamics.configuration);
        mountSimulation(dynamics, module.mountSimulationPanel, detail, nextVisual, scenes[key]);
      }))) return;
      pendingVisual = null;
    } catch (error) {
      cancelPreparation();
      if (generation === id) failScene(error);
    } finally { client?.dispose(); }
    return;
  }
  if (!entry.automation && !scenario) {
    worker?.postMessage({ type: 'stop', id });
    if (!entry.preview) { (await panel)(); if (generation !== id) return; revealModel(null); ui.loaded(false); return; }
    beginLoading(key);
    try {
      const page = entry.videoImitation ? sceneModule : null;
      const [nextVisual, commitPanel, video] = await Promise.all([prepareVisual(key), panel, page]);
      if (generation !== id) return;
      if (video) {
        const client = video.createVideoImitation({ stage, visual: nextVisual, model: key, onError: ui.toast });
        videoSession = client;
        if (!enterScene(nextVisual, key, () => commitPanel(() => client.mount(ui.authoringPanels())), () => nextVisual.reset())) return;
      } else if (!enterScene(nextVisual, key, commitPanel, () => nextVisual.reset())) return;
      pendingVisual = null;
    } catch (error) {
      cancelPreparation();
      if (generation === id) { videoSession?.dispose(); videoSession = null; failScene(error); }
    }
    return;
  }
  if (demo) {
    if (ui.method === 'vr') ui.setMethod('vr-setup');
    worker?.terminate(); worker = null;
    let playerAssets = demoAssets;
    releaseLoading = () => { discardVisual(); playerAssets?.dispose(); playerAssets = null; };
    try {
      const [model, commitPanel] = await Promise.all([prepareVisual(key), panel]);
      if (generation !== id) return;
      applyDemoFrame(demo, key, model);
      preparing = false;
      stage.setModel(model.scene, { frameCamera: false });
      visual = model; modelName = key; pendingVisual = null;
      commitPanel();
      playerAssets = null;
      await presentDemo(demo, playerModule, demoAssets, generation);
    } catch (error) { cancelPreparation(); if (generation === id) failScene(error); }
    return;
  }
  if (readOnlyTeleop) {
    worker?.terminate(); worker = null;
    beginLoading(key);
    try {
      const [nextVisual, commitPanel] = await Promise.all([prepareVisual(key), panel]);
      if (generation !== id) return;
      if (enterScene(nextVisual, key, commitPanel, nextVisual.reset)) pendingVisual = null;
    } catch (error) {
      cancelPreparation();
      if (generation === id) failScene(error);
    }
    return;
  }
  ensureWorker();
  ui.setGrippers(grippers);
  beginLoading(key, [
    { id: 'simulation', label: msg.loading.simulation, resources: ['mujoco', ...scenePhysicsFiles(key)] },
    { id: 'ik', label: msg.loading.locus, resources: runtimeResources.filter((key) => key !== 'mujoco') },
    ...scenePhysicsGroups(key),
  ], workerStarted ? undefined : msg.loading.worker);
  try {
    const physical = new Promise((resolve, reject) => { workerWait = { id: generation, resolve, reject }; });
    worker.postMessage({ type: 'load', id: generation, name: key });
    const [nextVisual, first, commitPanel, module] = await Promise.all([prepareVisual(key), physical, panel, entry.automation ? sceneModule : null]);
    if (generation !== id) return;
    let mountPanel = commitPanel;
    if (module) {
      const session = module.createRoboPanel({ visual: nextVisual, stage, metadata: first.metadata,
        send: (type, data = {}) => { if (generation === id) worker?.postMessage({ type, id: generation, ...data }); },
      });
      roboSession = session;
      mountPanel = () => commitPanel(() => { if (roboSession === session) session.mount(ui.authoringPanels(), name, module.intro); });
    }
    if (!enterScene(nextVisual, key, mountPanel, () => nextVisual.update(first), true)) return;
    pendingVisual = null;
    metadata = first.metadata; targets = first.targets; snapshot = first;
    ui.configureSimulation(metadata.simulation);
    ready = true;
    ui.wristCameras.setScene(metadata.wristCameras);
    ui.observe(first.status);
    xr.setScene(metadata, targets);
    phone.setScene(metadata, targets);
    phone.setPaused(first.status.paused); gesture.setPaused(first.status.paused);
    updateHandles();
    stage?.setTick(draw);
    worker.postMessage({ type: 'activate', id });
    worker.postMessage({ type: 'backend', id, value: entry.automation ? 'DAQP' : ui.state.backend });
    roboSession?.activate();
  } catch (error) {
    if (generation === id) stage?.setModel(null);
    cancelPreparation();
    if (generation !== id || error.name === 'AbortError') return;
    failScene(error);
  }
}
function onWorkerMessage({ data }) {
  if (data.type === 'started') workerStarted = true;
  if (data.id !== id) return;
  if (data.type.startsWith('robo-')) { roboSession?.receive(data); return; }
  if (data.type === 'started') ui.progress('worker', 'done');
  else if (data.type === 'download') downloadProgress(data);
  else if (data.type === 'progress') ui.progress(data.step, data.status);
  else if (data.type === 'loaded') { workerWait?.resolve(data); workerWait = null; }
  else if (data.type === 'error') {
    if (workerWait) { workerWait.reject(new Error(data.message)); workerWait = null; }
    else failScene(new Error(data.message));
  } else if (data.type === 'suspended') {
    ui.observeSimulation({ ...data.status, paused: true });
    if (demoSession) { demoSession.frame = data; demoSession.resolve?.(); demoSession.resolve = null; demoSession.reject = null; }
    framePending = false;
  } else if (data.type === 'snapshot') {
    if (demoSession) demoSession.frame = data; else snapshot = data;
    if (data.ticked) framePending = false;
    stage.invalidate();
  }
};
function onWorkerError(event) {
  const error = new Error(event.message || msg.loading.solverFailed);
  worker?.terminate(); worker = null;
  if (workerWait) { workerWait.reject(error); workerWait = null; }
  else failScene(error);
};
function failScene(error) {
  disposeDynamics();
  roboSession?.reject(error);
  downloads.cancel();
  demoRequest?.abort();
  demoSession?.reject?.(error); demoSession = null; demoLoading = null;
  demoPlayer?.dispose(); demoPlayer = null; ui.endDemo();
  ready = false;
  framePending = false;
  pendingInputs = {};
  worker?.postMessage({ type: 'stop', id });
  phone.setScene(null, null); gesture.hold();
  xr.stop();
  stage?.setTick(null);
  stage?.setHandles(false);
  stage?.setModel(null);
  releaseLoading();
  clearPreview();
  cancelSceneReveal();
  fadeCanvas.style.opacity = '';
  visual?.dispose();
  visual = null;
  ui.error(error.message);
}
function requestFrame(frame) {
  if (framePending) return;
  framePending = true;
  const buffers = frame ? { poses: frame.poses, qpos: frame.qpos, skins: frame.skins, field: frame.field, sceneRevision: frame.sceneRevision } : {};
  const transfer = frame ? [frame.poses.buffer, ...(frame.qpos ? [frame.qpos.buffer] : []), ...frame.skins.map((skin) => skin.buffer), ...(frame.field ? [frame.field.values.buffer] : [])] : [];
  worker.postMessage({ type: 'tick', id, ...buffers }, transfer);
  pendingInputs = {};
}
function draw() {
  if (!ready) return;
  if (!snapshot) { requestFrame(); return; }
  const frame = snapshot;
  snapshot = null;
  if (!roboSession?.replaying) visual.update(frame);
  roboSession?.preview(frame);
  targets = frame.targets;
  for (const input of Object.values(pendingInputs)) if (input.type === 'target') targets[input.side] = input.pose;
  xr.updateTargets(targets);
  xr.updateFrame(frame);
  observer?.snapshot(frame);
  phone.updateTargets(targets);
  phone.setPaused(frame.status.paused); gesture.setPaused(frame.status.paused);
  updateHandles();
  ui.observe(frame.status);
  if (frame.status.paused) stage?.setTick(null);
  requestFrame(frame);
}

async function presentDemo(data, module, assets, generation) {
  if (generation !== id) { assets.dispose(); return; }
  demoLoading?.complete();
  const container = ui.beginDemo();
  if (narrowWorkspace()) syncViewInsets();
  const mounts = demoFor(data.scene)?.wristCameras;
  demoPlayer = module.createDemoPlayer({
    data, stage, visual, container, exit: exitDemo, assets, syncViewInsets, ...ui.demoContent,
    camera: scenes[data.model].camera,
    wristControls: mounts?.some(Boolean) ? ui.wristCameras.controls : '',
    refreshWristCameras() { wristCamerasDirty = true; },
  });
  ui.wristCameras.setDemoPanel(container, mounts);
  demoPlayer.tick(); stage.update();
  await ui.expandDemo();
  if (generation === id && demoPlayer) demoPlayer.play();
}
async function exitDemo() {
  if (!demoPlayer) return;
  const generation = id, session = demoSession;
  const finish = demoPlayer.dispose({ remove: false }); demoPlayer = null;
  await ui.endDemo(true);
  finish();
  syncViewInsets();
  if (generation !== id) return;
  demoSession = null;
  if (!session) { await select(current); return; }
  snapshot = session.frame; targets = snapshot.targets; framePending = false; pendingInputs = {};
  visual.update(snapshot); stage.update();
  ready = true; ui.setReady(true); ui.observe(snapshot.status);
  if (ui.method === 'gesture') ui.setMethod('gesture');
  phone.setScene(metadata, targets); xr.setScene(metadata, targets);
  updateHandles(); stage?.setTick(draw);
  worker.postMessage({ type: 'activate', id });
  setWorkspaceURL(current, false);
}
async function startDemo(name) {
  const entry = demoFor(name);
  if (!workspaceActive || !entry || demoPlayer || demoSession) return;
  ui.cancelLoadingExit();
  demoRequest?.abort();
  const request = new AbortController();
  demoRequest = request;
  const generation = id;
  const retained = ready && current === name && modelName === entry.model;
  const files = new Map([...controllerResources, ...(!retained ? modelResources(entry.model) : [])].map((key) => [key, { loaded: 0, size: manifest[key].size, done: false, cached: null }]));
  let record = { loaded: 0, total: 0, done: false }, prepared = false, timer, assets;
  function progress() {
    const values = [...files.values()], network = values.filter((file) => file.cached !== true);
    const total = record.total + network.reduce((sum, file) => sum + file.size, 0), loaded = record.loaded + network.reduce((sum, file) => sum + file.loaded, 0);
    ui.demoProgress(prepared ? 100 : record.total && values.every((file) => file.cached !== null) ? Math.min(99, loaded / total * 100) : 0, [record.done, values.every((file) => file.done), prepared]);
  }
  const loading = { resource(file) { if (files.has(file.key)) { files.set(file.key, file); progress(); } }, complete() { prepared = true; progress(); } };
  demoLoading = loading;
  try {
    ui.demoPending(true);
    await ensureStage();
    if (request.signal.aborted || generation !== id) return;
    const camera = stage.transitionCamera(scenes[entry.model].camera);
    timer = setTimeout(() => { if (!request.signal.aborted) { ui.prepareDemo(); progress(); } }, 180);
    let suspended = Promise.resolve();
    if (retained) {
      ready = false; stage.setTick(null); stage.setHandles(false);
      stopInputs();
      suspended = new Promise((resolve, reject) => { demoSession = { frame: snapshot, resolve, reject }; });
      worker.postMessage({ type: 'suspend', id });
    }
    const moduleTask = import('./demos/player.js');
    const assetsTask = moduleTask.then((module) => module.loadControllers(downloads)).then((value) => { if (request.signal.aborted) value.dispose(); else assets = value; return value; });
    const [data, module] = await Promise.all([loadDemo(name, request.signal, (value) => { record = value; progress(); }), moduleTask, assetsTask, suspended, camera]);
    if (request.signal.aborted || generation !== id) return;
    clearTimeout(timer);
    if (retained) {
      applyDemoFrame(data, modelName, visual);
      if (ui.method === 'vr') ui.setMethod('vr-setup');
      const owned = assets; assets = null;
      await presentDemo(data, module, owned, generation);
      if (request.signal.aborted || generation !== id) return;
      setWorkspaceURL(name, true);
    } else {
      if (!document.querySelector('#demo-panel')) { ui.prepareDemo(); progress(); }
      const owned = assets; assets = null;
      await select(name, { demo: data, demoAssets: owned, playerModule: module });
    }
  } catch (error) {
    request.abort();
    if (generation === id) {
      await ui.endDemo(true);
      if (demoSession?.frame) {
        snapshot = demoSession.frame; demoSession = null; ready = true;
        if (ui.method === 'gesture') ui.setMethod('gesture');
        stage?.setTick(draw); updateHandles(); worker.postMessage({ type: 'activate', id });
      }
      if (error.name !== 'AbortError') { ui.toast(error.message); if (!visual) void select(name); }
    }
  }
  finally {
    clearTimeout(timer); assets?.dispose();
    if (demoRequest === request) demoRequest = null;
    if (demoLoading === loading) { demoLoading = null; ui.demoPending(false); }
  }
}

function drawWristCameras(revision) {
  if ((!ready && !demoPlayer && !notebookSession) || !visual) return;
  const { views, level } = ui.wristCameras;
  wristCameraView.update(visual, views, level, revision, wristCamerasDirty);
  wristCamerasDirty = false;
}
async function openWorkspace(name, demo, { immediateLoading = false, startup = [] } = {}) {
  if (demo && demoFor(name)) {
    if (workspaceActive && (!ready || current !== name || demoPlayer || demoSession || demoRequest)) leaveWorkspace();
    workspaceActive = true;
    await startDemo(name);
    return;
  }
  if (!workspaceActive) {
    workspaceActive = true;
    current = null;
  }
  const request = selectionRequest + 1;
  try { await select(name, { immediateLoading, startup }); }
  catch (error) { if (workspaceActive && request === selectionRequest) failScene(error); }
}

function leaveWorkspace() {
  if (!workspaceActive) return;
  workspaceActive = false;
  selectionRequest++;
  id++;
  ready = false;
  framePending = false;
  pendingInputs = {}; unsentInputs = {};
  workerWait?.reject(new DOMException(msg.loading.back, 'AbortError')); workerWait = null;
  demoSession?.reject?.(new DOMException(msg.loading.back, 'AbortError')); demoSession = null;
  demoRequest?.abort(); demoRequest = null; demoLoading = null;
  downloads.cancel();
  stage?.setTick(null);
  if (stage && visual) { captureScene(); fadeCanvas.style.opacity = '1'; }
  disposeDynamics();
  cancelSceneReveal();
  demoPlayer?.dispose(); demoPlayer = null;
  roboSession?.dispose(); roboSession = null;
  notebookSession?.dispose(); notebookSession = null;
  notebookRuntime?.dispose(); notebookRuntime = null;
  videoSession?.dispose(); videoSession = null;
  worker?.terminate(); worker = null;
  xr.stop(); xr.setScene(null, null);
  phone.stop(); phone.setScene(null, null); gesture.stop();
  ui.wristCameras.setScene(null);
  stage?.setHandles(false);
  stage?.setModel(null);
  releaseLoading(); releaseLoading = () => {};
  clearPreview();
  visual?.dispose(); visual = null;
  current = modelName = metadata = targets = snapshot = null;
  ui.leave();
}

const saved = localStorage.getItem('metalbrew.input');
if (saved) ui.setMethod(saved);
if (observer) {
  const params = new URLSearchParams(location.search);
  void openWorkspace(sceneEntry(params.get('scene'))?.id || scenarios[0].id, params.has('demo'));
}
window.addEventListener('pageshow', (event) => { if (event.persisted && ui.method === 'gesture') ui.setMethod('gesture'); });
window.addEventListener('pagehide', (event) => { roboSession?.suspend(); gesture.stop(); if (!event.persisted) { disposeDynamics(); layoutObserver.disconnect(); downloads.cancel(); ready = false; demoPlayer?.dispose(); demoRequest?.abort(); roboSession?.dispose(); videoSession?.dispose(); worker?.terminate(); notebookSession?.dispose(); notebookRuntime?.dispose(); xr.dispose(); phone.dispose(); visual?.dispose(); ui.wristCameras.dispose(); wristCameraView?.dispose(); stage?.captureCamera?.dispose(); stage?.dispose(); } });
export const app = { get stage() { return stage; }, select, open: openWorkspace, leave: leaveWorkspace, pauseRendering() { stage?.setTick(null); notebookSession?.suspendMotion?.(); videoSession?.suspendMotion(); }, navigation({ exploreURL, update }) { updateWorkspaceURL = update; ui.setExploreURL(exploreURL); }, command, ui, get xr() { return xr; }, startDemo, get ready() { return ready; }, get scene() { return current; }, get modelName() { return modelName; }, get targets() { return targets; }, get metadata() { return metadata; }, get visual() { return visual; }, get dynamics() { return dynamics; }, moveTarget };
