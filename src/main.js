import { locale, msg } from './language.js';
import { handSkill } from './hand-skills.js';
import './style.css';
import { createUI } from './ui.js';
import { loadScene, sceneAlias, sceneEntry, sceneCategory, scenarios } from './scenes/index.js';
import { loadDemo, demoFor, controllerResources } from './demos.js';
import { currentTheme, observeTheme } from './theme.js';
import observer from 'virtual:playground-observer';
import { Downloads, dynamicsResources, grainResource, manifest, runtimeResources, scenes, modelResources, resourceIdentity, previewResource, loadingDelay, transitionDuration, sceneTransitionDuration } from './runtime.js';
import { exampleSpeechFiles } from './studio/speech-examples.js';
import { speechModel, speechResources } from './studio/speech-data.js';
import { environmentIdentity, notebookResources, notebookRuntimeEnvironment, resourceLabels } from './notebook/environment.js';
import { stageStep } from './loading-screen.js';
import { canOpenOnDevice, isTeleopScene, mobileDevice, mobileWorkspace, touchInput } from './mobile-layout.js';

const canvas = document.querySelector('#scene');
const sceneView = document.querySelector('#scene-view');
sceneView.style.setProperty('--scene-transition-duration', `${sceneTransitionDuration}ms`);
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
    import('./scene.js'), import('./xr.js'), import('./phone.js'), import('./gesture/desktop.js'), import('./notebook/camera.js'), import('./wrist-camera-view.js'),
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
let previewUrl, previewName, previewRequest = 0, cameraReady = Promise.resolve();
function clearPreview() {
  previewName = null; previewRequest++;
  preview.classList.remove('visible');
  preview.style.visibility = '';
  preview.removeAttribute('src');
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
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
    await cameraReady;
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
async function revealModel(nextVisual, generation, apply) {
  const loading = document.body.classList.contains('is-loading');
  if (loading) {
    if (preview.classList.contains('visible')) {
      await Promise.all(preview.getAnimations().map((animation) => animation.finished.catch(() => {})));
      if (generation !== id) return;
    }
    captureScene();
  }
  apply();
  stage?.setModel(nextVisual?.scene ?? null, { frameCamera: false });
  fadeCanvas.style.opacity = '';
  preview.style.visibility = 'hidden';
  if (loading) {
    const animation = fadeCanvas.animate([{ opacity: 1 }, { opacity: 0 }], { duration: transitionDuration, easing: 'cubic-bezier(.2,.8,.2,1)' });
    revealAnimation = animation;
    await animation.finished.catch(() => {});
    if (revealAnimation === animation) revealAnimation = null;
  } else {
    document.body.classList.remove('is-switching');
    await new Promise(requestAnimationFrame);
    await Promise.all(sceneView.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => {})));
  }
  if (generation === id) {
    clearPreview();
    fadeContext.clearRect(0, 0, fadeCanvas.width, fadeCanvas.height);
  }
}
let releaseLoading = () => {};
let worker, workerStarted = false, notebookSession, notebookRuntime, roboSession, videoSession;
function ensureWorker() {
  if (worker) return;
  workerStarted = false;
  worker = new Worker(new URL('./physics-worker.js', import.meta.url), { type: 'module', name: locale });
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
let dynamics = null;

function mountSimulation(session, key) {
  const onError = (error) => { if (dynamics === session) failScene(error); };
  let previous;
  function tick() {
    const now = performance.now();
    try { session.advance(Math.min((now - previous) / 1000, 0.05)); }
    catch (error) { onError(error); }
    previous = now;
  }
  session.mount(ui.authoringPanels().detail, {
    config: scenes[key], redraw: stage.invalidate, transitionCamera: stage.transitionCamera,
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
  dynamics.dispose();
  dynamics = null;
}

function command(type, data = {}) {
  if (type === 'retry') { select(current); return; }
  if (type === 'reset' && roboSession) { void roboSession.resetScene(); return; }
  if (type === 'reset' && notebookSession) { notebookSession.resetScene(); return; }
  if (!ready) return;
  if ((readOnlyDevice || sceneEntry(current)?.teleop === false) && (type === 'hands' || type === 'target')) return;
  if (['reset', 'reset-motion', 'pause'].includes(type)) { phone.hold(); xr.hold(); gesture.hold(); pendingInputs = {}; unsentInputs = {}; }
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
  if (grippers) return [state.grips[side] ? 0.9 : 0];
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
const gestureOptions = {
  canMove: () => ready && ui.method === 'gesture' && Boolean(metadata) && !document.hidden,
  setActive: (value) => stage?.setPixelRatioLimit(value ? 1 : Infinity),
  currentTarget: (side) => targets?.[side],
  viewRotation: (result) => stage.viewRotation(result),
  target: moveTarget,
};
const ui = createUI({
  select,
  method(method) { localStorage.setItem('metalbrew.input', method || ''); updateHandles(); },
  command,
  variant(value) { if (!ready || !sceneEntry(current)?.endEffectors || grippers === value) return; grippers = value; localStorage.setItem('metalbrew.eef', value ? 'gripper' : 'hand'); select(current); },
  hand(side, state) { if (ready) command('hands', { side, values: handValues(side, state) }); },
  handleMode(mode) { stage?.setHandleMode(mode); },
  loading(value) { stage?.setLoading(value); },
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
  if (narrowWorkspace()) {
    sceneView.style.setProperty('--scene-offset-x', '0px');
    sceneView.style.removeProperty('--scene-preview-height');
    if (!stage) return;
    const { clientWidth: width, clientHeight: height } = canvas;
    const demo = document.body.classList.contains('is-demo');
    const panel = demo ? workspaceRoot.querySelector('.demo-panels') : panels;
    const playback = demo && workspaceRoot.querySelector('.demo-playback:not([inert])');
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
function updateHandles() { stage?.setHandles(ready && sceneEntry(current)?.teleop !== false && ui.method === 'mouse', targets, moveTarget); }

let selectionRequest = 0;
async function select(name, { demo = null, demoAssets = null, playerModule = null, immediateLoading = false, startup = [] } = {}) {
  name = sceneAlias(name);
  const entry = sceneEntry(name);
  if (!entry || !workspaceActive || (!observer && !canOpenOnDevice(name))) { demoAssets?.dispose(); return; }
  const readOnlyTeleop = readOnlyDevice && isTeleopScene(entry);
  const request = ++selectionRequest;
  const needsStage = !stage && entry.notebook?.mode !== 'python';
  if (!demo) immediateLoading ||= document.body.classList.contains('workspace-entry');
  const crossCategory = Boolean(current && id > 0 && sceneCategory(current) !== sceneCategory(name));
  const releaseRoboUI = roboSession?.dispose({ preserveUI: true }); roboSession = null;
  const releaseNotebookUI = notebookSession?.dispose({ preserveUI: true }); notebookSession = null;
  const releaseUI = releaseRoboUI || releaseNotebookUI;
  disposeDynamics();
  videoSession?.dispose(); videoSession = null;
  if (!demo) grippers = !entry.endEffectors || localStorage.getItem('metalbrew.eef') !== 'hand';
  const notebookEntry = entry?.notebook;
  if (!notebookEntry || notebookRuntime?.identity !== environmentIdentity(notebookRuntimeEnvironment(notebookEntry))) { notebookRuntime?.dispose(); notebookRuntime = null; }
  const key = demo?.model ?? (entry.preview || entry.endEffectors?.[grippers ? 'gripper' : 'hand'] || name);
  const retainedVisual = visual && modelName && scenes[key] && resourceIdentity(modelResources(modelName)) === resourceIdentity(modelResources(key)) ? visual : null;
  downloads.cancel();
  demoRequest?.abort(); demoRequest = null;
  demoSession?.reject?.(new DOMException(msg.loading.changed, 'AbortError')); demoSession = null;
  demoPlayer?.dispose(); demoPlayer = null;
  if (!demo) { demoLoading = null; ui.endDemo(); }
  current = name;
  if (entry?.teleop === false) { xr.stop(); phone.stop(); gesture.stop(); pendingInputs = {}; }
  const loadingStarted = performance.now();
  const generation = ++id;
  const modelProgress = (status) => { if (generation === id) ui.progress('model', status); };
  let preparing = true, loadingGate;
  if (!immediateLoading) document.body.classList.remove('is-loading', 'workspace-entry');
  const switching = !demo && !immediateLoading;
  document.body.classList.toggle('is-switching', switching);
  revealAnimation?.cancel();
  if (switching) {
    captureScene();
    fadeCanvas.style.opacity = '1';
  } else fadeCanvas.style.opacity = '';
  const transitionEntered = !switching || matchMedia('(prefers-reduced-motion: reduce)').matches ? Promise.resolve() : new Promise(requestAnimationFrame).then(() => Promise.all([
    new Promise((resolve) => setTimeout(resolve, sceneTransitionDuration)),
    ...sceneView.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => {})),
  ]));
  function showPreview(available) {
    if (!available || generation !== id || !preparing) return;
    preview.getBoundingClientRect();
    preview.classList.add('visible');
  }
  function prepareView(key) {
    if (key) stage.setCamera(scenes[key].camera);
    cameraReady = Promise.resolve();
    if (immediateLoading) {
      ui.prepareSceneLayout(name);
      syncViewInsets();
      return;
    }
    const placeholder = retainedVisual || !key ? Promise.resolve(false) : preparePreview(key, generation);
    const showLoading = async () => {
      if (generation !== id || !preparing) return;
      fadeCanvas.style.opacity = '';
      ui.showLoading();
      document.body.classList.remove('is-switching');
      await new Promise(requestAnimationFrame);
      await Promise.all(panels.getAnimations().map((animation) => animation.finished.catch(() => {})));
      if (generation !== id || !preparing) return;
      ui.prepareSceneLayout(name);
      syncViewInsets();
    };
    if (crossCategory) {
      loadingGate = showLoading();
      Promise.all([placeholder, loadingGate]).then(([available]) => showPreview(available));
    } else {
      const delay = new Promise((resolve) => setTimeout(resolve, Math.max(0, loadingDelay - (performance.now() - loadingStarted))));
      loadingGate = Promise.all([placeholder, delay, cameraReady]).then(async ([available]) => {
        if (generation !== id || !preparing) return;
        await showLoading();
        showPreview(available);
      });
    }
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
  async function enterScene(nextVisual, key, commitPanel, apply = () => {}, interactive = false) {
    if (crossCategory || performance.now() - loadingStarted >= loadingDelay) await loadingGate;
    if (generation !== id) return false;
    preparing = false;
    await transitionEntered;
    if (generation !== id) return false;
    commitPanel();
    syncViewInsets();
    await revealModel(nextVisual, generation, apply);
    if (generation !== id) return false;
    await ui.finishLoading();
    if (generation !== id) return false;
    visual = nextVisual; modelName = key;
    ui.loaded(interactive);
    document.body.classList.remove('is-switching');
    return true;
  }
  ready = false;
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
  async function prepareVisual(key) {
    const model = retainedVisual || await loadModel(key, downloads, modelProgress);
    if (failed || generation !== id) {
      if (!retainedVisual) model.dispose();
      throw new DOMException(msg.loading.changed, 'AbortError');
    }
    pendingVisual = model;
    modelProgress('done');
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
  const panel = ui.select(name, releaseUI);
  const authoringModule = entry.studio ? import('./studio/index.js') : entry.notebook ? import('./notebook/index.js') : null;
  setWorkspaceURL(name, Boolean(demo));
  workerWait?.reject(new DOMException(msg.loading.changed, 'AbortError'));
  workerWait = null;
  if (entry.studio) {
    worker?.postMessage({ type: 'stop', id });
    const resources = notebookResources(entry.studio);
    const examples = `scenes/${entry.studio.scene}/examples.json`;
    try {
      const [module, page] = await Promise.all([authoringModule, loadScene(name)]);
      if (generation !== id) return;
      beginLoading(key, [
        ...Object.entries(resources).map(([id, keys]) => ({ id, label: resourceLabels[id] || id, resources: keys })),
        { id: 'speech', label: msg.loading.speech(speechModel), resources: speechResources },
        { id: 'examples', label: msg.loading.presets, resources: [...(manifest[examples] ? [examples] : []), ...exampleSpeechFiles(entry.studio.scene, page.examples)] },
      ], msg.loading.generator);
      const client = module.createStudio({ page, environment: entry.studio, stage, generation, resource: downloadProgress, progress: ui.progress, onError: ui.toast });
      notebookSession = client;
      const [nextVisual, , commitPanel] = await Promise.all([prepareVisual(key), client.ready, panel]);
      if (generation !== id) { client.dispose(); return; }
      if (!await enterScene(nextVisual, key, () => commitPanel(() => client.mount(ui.authoringPanels())), () => client.attach(nextVisual))) return;
      pendingVisual = null;
    } catch (error) {
      preparing = false; failed = true; discardVisual();
      if (generation === id) { notebookSession?.dispose(); notebookSession = null; failScene(error); }
    }
    return;
  }
  if (entry.notebook) {
      worker?.postMessage({ type: 'stop', id });
      xr.stop(); phone.stop(); gesture.stop();
      const item = entry;
      const key = item.preview;
      const resources = notebookResources(notebookRuntimeEnvironment(item.notebook));
      beginLoading(key, [
        ...Object.entries(resources).map(([id, keys]) => ({ id, label: resourceLabels[id] || id, resources: keys })),
      ], 'Notebook Worker');
      try {
        const [module, page] = await Promise.all([authoringModule, loadScene(name)]);
        if (generation !== id) return;
        notebookRuntime ??= module.createNotebookRuntime(item.notebook);
        const client = module.createNotebook({ page, stage: key ? stage : null, generation, resource: downloadProgress, progress: ui.progress, onError: ui.toast, runtime: notebookRuntime, sim2real: observer ? null : item.sim2real });
        notebookSession = client;
        const modelTask = key ? prepareVisual(key) : Promise.resolve(null);
        const [nextVisual, , commitPanel] = await Promise.all([modelTask, client.ready, panel, cameraReady]);
        if (generation !== id) { client.dispose(); return; }
        const mountPanel = () => commitPanel(() => client.mount(ui.authoringPanels()));
        if (!await enterScene(nextVisual, key, mountPanel, () => { if (nextVisual) client.attach(nextVisual); })) return;
        pendingVisual = null;
        client.enableInputs();
      } catch (error) {
        preparing = false; failed = true; discardVisual();
        if (generation === id) { notebookSession?.dispose(); notebookSession = null; failScene(error); }
      }
      return;
    }
  if (entry.simulationDemo) {
    worker?.postMessage({ type: 'stop', id });
    beginLoading(key, [{ id: 'dynamics', label: msg.loading.dynamics, resources: dynamicsResources(key) }]);
    let client;
    try {
      const physics = loadScene(name).then(async (module) => {
        if (generation !== id || failed) return;
        const session = await module.prepareDynamics(downloads, key);
        if (generation !== id || failed) { session.dispose(); return; }
        client = session;
        ui.progress('dynamics', 'done');
      });
      const [nextVisual, commitPanel] = await Promise.all([prepareVisual(key), panel, physics]);
      if (generation !== id) return;
      client.attach(nextVisual);
      if (!await enterScene(nextVisual, key, commitPanel)) return;
      pendingVisual = null;
      dynamics = client;
      client = null;
      ui.configureSimulation(dynamics.configuration);
      mountSimulation(dynamics, key);
    } catch (error) {
      preparing = false; failed = true; discardVisual();
      if (generation === id) failScene(error);
    } finally { client?.dispose(); }
    return;
  }
  if (!entry.automation && !scenarios.some((s) => s.id === name)) {
    worker?.postMessage({ type: 'stop', id });
    const item = entry;
    if (!item?.preview) { (await panel)(); if (generation !== id) return; clearPreview(); ui.loaded(false); document.body.classList.remove('is-switching'); return; }
    const key = item.preview;
    beginLoading(key);
    try {
      const page = entry.videoImitation ? loadScene(name) : null;
      const [nextVisual, commitPanel, video] = await Promise.all([prepareVisual(key), panel, page, cameraReady]);
      if (generation !== id) return;
      if (video) {
        const client = video.createVideoImitation({ stage, visual: nextVisual, model: key, onError: ui.toast });
        videoSession = client;
        if (!await enterScene(nextVisual, key, () => commitPanel(() => client.mount(ui.authoringPanels())), () => nextVisual.reset())) return;
      } else if (!await enterScene(nextVisual, key, commitPanel, () => nextVisual.reset())) return;
      pendingVisual = null;
    } catch (error) {
      preparing = false; failed = true; discardVisual();
      if (generation === id) { videoSession?.dispose(); videoSession = null; failScene(error); }
    }
    return;
  }
  if (demo) {
    xr.stop(); phone.stop(); gesture.stop();
    if (ui.method === 'vr') ui.setMethod('vr-setup');
    worker?.terminate(); worker = null;
    let nextVisual, playerAssets, failed = false;
    playerAssets = demoAssets;
    releaseLoading = () => { nextVisual?.dispose(); nextVisual = null; playerAssets?.dispose(); playerAssets = null; };
    try {
      const modelTask = retainedVisual ? Promise.resolve(retainedVisual) : loadModel(key, downloads).then((model) => {
        if (failed || generation !== id) model.dispose(); else nextVisual = model;
        return model;
      });
      const [model, commitPanel] = await Promise.all([modelTask, panel]);
      if (generation !== id) return;
      const version = new URL(manifest[modelResources(key)[0]].url).searchParams.get('asset');
      if (demo.modelVersion !== version || demo.frames[0].poses.length !== model.bodies.length * 7) throw new Error(msg.loading.modelChanged);
      preparing = false;
      model.update(demo.frames[0]);
      stage?.setModel(model.scene, { frameCamera: false });
      visual = model; modelName = key; nextVisual = null;
      commitPanel();
      playerAssets = null;
      await presentDemo(demo, playerModule, demoAssets, generation);
    } catch (error) { preparing = false; failed = true; if (generation === id) failScene(error); }
    return;
  }
  if (readOnlyTeleop) {
    worker?.terminate(); worker = null;
    beginLoading(key);
    try {
      const [nextVisual, commitPanel] = await Promise.all([prepareVisual(key), panel]);
      if (generation !== id) return;
      if (await enterScene(nextVisual, key, commitPanel, nextVisual.reset)) pendingVisual = null;
    } catch (error) {
      preparing = false; failed = true; discardVisual();
      if (generation === id) failScene(error);
    }
    return;
  }
  ensureWorker();
  ui.setGrippers(grippers);
  const nextModelName = key;
  beginLoading(nextModelName, [
    { id: 'simulation', label: msg.loading.simulation, resources: ['mujoco', `scenes/${nextModelName}/physics.mjb`, `scenes/${nextModelName}/physics.json`] },
    { id: 'ik', label: msg.loading.locus, resources: runtimeResources.filter((key) => key !== 'mujoco') },
    ...(grainResource(nextModelName) ? [{ id: 'grains', label: msg.loading.particles, resources: ['jolt', grainResource(nextModelName)] }] : []),
  ], workerStarted ? undefined : msg.loading.worker);
  try {
    const physical = new Promise((resolve, reject) => { workerWait = { id: generation, resolve, reject }; });
    worker.postMessage({ type: 'load', id: generation, name: nextModelName });
    const model = prepareVisual(nextModelName);
    const [nextVisual, first, commitPanel] = await Promise.all([model, physical, panel, cameraReady]);
    if (generation !== id) return;
    let mountPanel = commitPanel;
    if (entry.automation) {
      const module = await loadScene(name);
      if (generation !== id) return;
      const session = module.createRoboPanel({ visual: nextVisual, stage, metadata: first.metadata,
        send: (type, data = {}) => { if (generation === id) worker?.postMessage({ type, id: generation, ...data }); },
      });
      roboSession = session;
      mountPanel = () => commitPanel(() => { if (roboSession === session) session.mount(ui.authoringPanels(), name, module.intro); });
    }
    if (!await enterScene(nextVisual, nextModelName, mountPanel, () => nextVisual.update(first), true)) return;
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
    preparing = false;
    failed = true;
    if (generation === id) stage?.setModel(null);
    discardVisual();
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
    if (data.ticked) framePending = false; stage.invalidate();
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
  fadeCanvas.style.opacity = '';
  visual?.dispose();
  visual = null;
  ui.error(error.message);
}
function requestFrame(frame) {
  if (framePending) return;
  framePending = true;
  const buffers = frame ? { poses: frame.poses, qpos: frame.qpos, skins: frame.skins, field: frame.field, sceneRevision: frame.status.shipping?.revision } : {};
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
  visual.update(data.frames[0]);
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
      ready = false; stage?.setTick(null); stage?.setHandles(false);
      xr.stop(); phone.stop(); gesture.stop(); pendingInputs = {};
      suspended = new Promise((resolve, reject) => { demoSession = { frame: snapshot, resolve, reject }; });
      worker.postMessage({ type: 'suspend', id });
    }
    const moduleTask = import('./demo-player.js');
    const assetsTask = moduleTask.then((module) => module.loadControllers(downloads)).then((value) => { if (request.signal.aborted) value.dispose(); else assets = value; return value; });
    const [data, module] = await Promise.all([loadDemo(name, request.signal, (value) => { record = value; progress(); }), moduleTask, assetsTask, suspended, camera]);
    if (request.signal.aborted || generation !== id) return;
    if (retained) {
      const version = new URL(manifest[modelResources(modelName)[0]].url).searchParams.get('asset');
      if (data.modelVersion !== version || data.frames[0].poses.length !== visual.bodies.length * 7) throw new Error(msg.loading.modelChanged);
      clearTimeout(timer);
      if (ui.method === 'vr') ui.setMethod('vr-setup');
      const owned = assets; assets = null;
      await presentDemo(data, module, owned, generation);
      if (request.signal.aborted || generation !== id) return;
      setWorkspaceURL(name, true);
    } else {
      clearTimeout(timer);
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
  if ((!ready && !demoPlayer) || !visual) return;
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
  revealAnimation?.cancel();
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
