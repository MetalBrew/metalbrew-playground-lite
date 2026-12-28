import { coverPath } from '../resources/workshop/archive.mjs';
import { source as sandboxSource } from './sandbox/frame.js';
import { motion } from './ui/lite-motion.js';
import { locale, msg } from './locales/index.js';
import { handSkill } from './teleop/hand-skills.js';
import './ui/workspace.css';
import { createUI } from './ui/workspace.js';
import { projects } from './workspace/store.js';
import { layout } from './workspace/layout.js';
import { configuredEntry, projectEnvironment } from './workspace/config.js';
import {
  workshop,
  sceneEntry,
  sceneCategory,
  firstScene,
  routeScene,
  setSceneRoute,
} from './scenes/index.js';
import { loadDemo, demoFor, controllerResources } from './demos/index.js';
import { currentTheme, observeTheme, useWorkshopDecorations } from './ui/theme.js';
import observer from 'virtual:playground-observer';
import { Downloads, manifest } from './scenes/downloads.js';
import {
  scenePhysicsFiles,
  scenePhysicsGroups,
  runtimeResources,
  scenes,
  modelResources,
  resourceIdentity,
  previewResource,
  previewZoom,
} from './scenes/resources.js';
import { canTeleop } from './ui/device.js';
import { createNotebookRuntime, releaseSpare } from './notebook/runtime.js';
import { simulationResources, pythonResources } from './notebook/environment.js';
import { idleRobots } from './sim2real/session.js';
import { loadingPlan } from './ui/loading-screen.js';
import {
  canOpenOnDevice,
  mobileDevice,
  mobileWorkspace,
  mobileHome,
  sideBySide,
  sheetPlayback,
} from './ui/mobile-layout.js';

const canvas = document.querySelector('#scene');
const sceneView = document.querySelector('#scene-view');
sceneView.style.setProperty('--loading-fade', motion.loadingFade + 'ms');
sceneView.style.setProperty('--scene-transition-duration', `${motion.scene.duration}ms`);
const resetIndicator = document.createElement('div');
resetIndicator.className = 'reset-indicator';
resetIndicator.setAttribute('aria-hidden', 'true');
sceneView.append(resetIndicator);
let stage,
  wristCameraView,
  wristCamerasDirty = false;
const idle = new Proxy({}, { get: (_, key) => (key === 'scale' ? 1 : () => {}) });
let xr = idle,
  phone = idle,
  gesture = idle;
let workspaceActive = Boolean(observer),
  updateWorkspaceURL;
const narrowWorkspace = () => !observer && mobileWorkspace.matches;
const readOnlyDevice = !observer && mobileDevice;
function setWorkspaceURL(name, demo) {
  if (updateWorkspaceURL) {
    updateWorkspaceURL(name, demo);
    return;
  }
  const url = new URL(location.href);
  setSceneRoute(url.searchParams, name);
  if (demo) url.searchParams.set('demo', '1');
  else url.searchParams.delete('demo');
  history.replaceState(history.state, '', url);
}
async function ensureStage() {
  if (stage || !workspaceActive) return;
  const [scene, { openViewport }, { createCameraCapture }, { createWristCameraView }] = await Promise.all([
    import('./rendering/stage.js'),
    import('./rendering/private.js'),
    import('./notebook/camera.js'),
    import('./rendering/wrist-camera-view.js'),
  ]);
  if (stage || !workspaceActive) return;
  const next = scene.createStage(canvas, {
    openViewport,
    afterRender: drawWristCameras,
    onResize: syncViewInsets,
  });
  try {
    next.captureCamera = createCameraCapture(next);
    wristCameraView = createWristCameraView(next, ui.toast);
  } catch (error) {
    next.captureCamera?.dispose();
    next.dispose();
    throw error;
  }
  stage = next;
  syncViewInsets();
}
async function ensureTeleop() {
  const [{ createXR }, { createPhone }, { createGestureDesktop }] = await Promise.all([
    import('./teleop/xr.js'),
    import('./phone/desktop.js'),
    import('./gesture/desktop.js'),
  ]);
  if (xr !== idle || !workspaceActive) return;
  const nextGesture = createGestureDesktop(gestureOptions);
  const nextPhone = createPhone(phoneOptions);
  try {
    xr = createXR(xrOptions);
  } catch (error) {
    nextPhone.dispose();
    throw error;
  }
  phone = nextPhone;
  gesture = nextGesture;
}
const preview = document.querySelector('#scene-preview');
const fadeCanvas = document.querySelector('#scene-fade');
const fadeContext = fadeCanvas.getContext('2d');
let revealAnimation;
let previewUrl,
  previewName,
  previewRequest = 0;
function clearPreview() {
  previewName = null;
  previewRequest++;
  preview.classList.remove('visible');
  preview.removeAttribute('src');
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
}
async function preparePreview(name, generation) {
  previewName = name;
  const request = ++previewRequest,
    key = previewResource(name, currentTheme(), current);
  const state = projects.get(current);
  const local = state?.changes.has(coverPath)
    ? state.changes.get(coverPath)
    : state?.imported && state.base.get(coverPath);
  if (!local && (!manifest[key] || state?.imported)) return;
  let url;
  try {
    const bytes = local || (await downloads.load([key]))[0];
    url = URL.createObjectURL(new Blob([bytes], { type: 'image/webp' }));
    const image = new Image();
    image.src = url;
    await image.decode();
    if (generation !== id || request !== previewRequest) {
      URL.revokeObjectURL(url);
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = url;
    preview.style.setProperty('--preview-scale', local ? 1 : 1 / previewZoom);
    preview.src = url;
    await preview.decode();
    return generation === id && request === previewRequest;
  } catch {
    if (url && previewUrl !== url) URL.revokeObjectURL(url);
  } finally {
    if (!local) downloads.release([key]);
  }
}
observeTheme(() => {
  if (previewName) void preparePreview(previewName, id);
});
function captureScene(bitmap) {
  if (!stage) return;
  fadeCanvas.width = canvas.width;
  fadeCanvas.height = canvas.height;
  if (bitmap) {
    fadeContext.drawImage(bitmap, 0, 0, fadeCanvas.width, fadeCanvas.height);
    bitmap.close();
  } else if (!stage.viewport) {
    stage.renderFrame();
    fadeContext.drawImage(canvas, 0, 0);
  }
  if (preview.classList.contains('visible') && preview.naturalWidth) {
    const imageBounds = preview.getBoundingClientRect(),
      canvasBounds = canvas.getBoundingClientRect();
    const ratio = fadeCanvas.width / canvasBounds.width;
    fadeContext.globalAlpha = Number(getComputedStyle(preview).opacity);
    fadeContext.filter = getComputedStyle(preview).filter;
    fadeContext.drawImage(
      preview,
      (imageBounds.left - canvasBounds.left) * ratio,
      (imageBounds.top - canvasBounds.top) * ratio,
      imageBounds.width * ratio,
      imageBounds.height * ratio,
    );
    fadeContext.filter = 'none';
    fadeContext.globalAlpha = 1;
  }
}
function cancelSceneReveal() {
  revealAnimation?.cancel();
  revealAnimation = null;
}

function revealModel() {
  if (document.body.classList.contains('is-loading')) return;
  clearPreview();
  fadeCanvas.style.opacity = '';
  if (document.body.classList.contains('is-switching') && !motion.reduced()) {
    revealAnimation = fadeCanvas.animate([{ opacity: 1 }, { opacity: 0 }], {
      ...motion.panel,
      fill: 'backwards',
    });
    revealAnimation.onfinish = ({ target }) => {
      if (target !== revealAnimation) return;
      revealAnimation = null;
      fadeContext.clearRect(0, 0, fadeCanvas.width, fadeCanvas.height);
    };
  } else fadeContext.clearRect(0, 0, fadeCanvas.width, fadeCanvas.height);
}
let releaseLoading = () => {};
let worker,
  workerStarted = false,
  notebookSession;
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
let id = 0,
  current = firstScene,
  modelName,
  visual,
  metadata,
  targets,
  snapshot,
  ready = false;
let demoPlayer = null,
  demoRequest = null;
let demoLoading = null;
let grippers = true;
let workerWait;
let framePending = false,
  pendingInputs = {};
let inputQueued = false,
  unsentInputs = {};
function command(type, data = {}) {
  if (type === 'retry') {
    select(current);
    return;
  }
  if (type === 'reset' && !data.objectsOnly && notebookSession) {
    notebookSession.resetScene();
    return;
  }
  if (!ready) return;
  if ((readOnlyDevice || !ui.teleopEnabled) && (type === 'hands' || type === 'target')) return;
  if (type === 'reset' || type === 'reset-motion') {
    ui.holdInputs(!data.objectsOnly);
    phone.hold();
    xr.hold();
    gesture.hold();
    pendingInputs = {};
    unsentInputs = {};
  }
  if (type === 'hands' || type === 'target') {
    const key = `${type}-${data.side}`;
    pendingInputs[key] = unsentInputs[key] = { type, ...data };
    if (!inputQueued) {
      inputQueued = true;
      const generation = id;
      queueMicrotask(() => {
        inputQueued = false;
        if (ready && generation === id)
          dispatch('inputs', { robot: metadata?.id, inputs: Object.values(unsentInputs) });
        unsentInputs = {};
      });
    }
    return;
  }
  dispatch(type, data);
}
function dispatch(type, data) {
  if (notebookSession) return notebookSession.control?.({ type, ...data });
  worker.postMessage({ type, id, ...data });
}
function moveTarget(side, pose, yaw = null) {
  if (!ready || readOnlyDevice || !ui.teleopEnabled) return;
  targets[side] = pose;
  command('target', { side, pose, yaw });
}
function handValues(side, state) {
  if (grippers) return [metadata.hand_limits[side][0][Number(state.grips[side])]];
  return handSkill(
    side,
    {
      pinch: Number(state.pinch[side]),
      wrap: Number(state.wrap[side]),
      thumb: state.thumbs[side],
    },
    metadata.hand_limits[side],
  );
}
const xrOptions = {
  isGrippers: () => grippers,
  isReady: () => ready,
  target: moveTarget,
  pose: observer?.pose,
  scale: (value, active) => stage.setTeleopScale(value, active),
  hand: (side, values) => command('hands', { side, values }),
  enter(device) {
    gesture.stop();
    ui.enterXR(device);
    updateHandles();
  },
  status(state) {
    ui.xrStatus(state);
  },
};
const phoneOptions = {
  isActive: () => ui.method === 'phone',
  target: moveTarget,
  grip(side, closed) {
    if (grippers) ui.state.grips[side] = closed;
    else ui.state.wrap[side] = closed;
    command('hands', { side, values: handValues(side, ui.state) });
  },
};
const currentTarget = (side) => targets?.[side];
const gestureOptions = {
  canMove: () => ready && ui.method === 'gesture' && Boolean(metadata) && !document.hidden,
  setActive: (value) => stage?.setPixelRatioLimit(value ? 1 : Infinity),
  currentTarget,
  viewRotation: (result) => stage.viewRotation(result),
  target: moveTarget,
};
const ui = createUI(
  {
    select,
    method(value) {
      if (!value) {
        pendingInputs = {};
        unsentInputs = {};
      }
      updateHandles();
    },
    command,
    hand(side, state) {
      if (ready) command('hands', { side, values: handValues(side, state) });
    },
    currentTarget,
    target: moveTarget,
    updateHandles,
    handleMode(mode) {
      stage?.setHandleMode(mode);
    },
    loading(value) {
      stage?.setLoading(value);
    },
    clearPreview,
    renderXR: (...args) => xr.render(...args),
    stopXR: () => xr.stop(),
    xrScale: (value) => (value === undefined ? xr.scale : xr.setScale(value)),
    xrMapping: (value) => (value === undefined ? xr.mapping : xr.setMapping(value)),
    renderXRPreview: (container) => xr.mountPreview(container),
    renderPhone: (...args) => phone.render(...args),
    stopPhone: () => phone.stop(),
    renderGesture: (...args) => gesture.render(...args),
    stopGesture: () => gesture.stop(),
    gestureScale: (value) => (value === undefined ? gesture.scale : gesture.setScale(value)),
    gestureSide: () => (gesture.activeSide === 1 ? 1 : 0),
    setGestureSide: (side) => gesture.side(side),
    redrawWristCameras() {
      wristCamerasDirty = true;
      stage?.invalidate();
    },
    startDemo,
  },
  { standalone: Boolean(observer) },
);
const panels = document.querySelector('.right-panels');
const navigation = document.querySelector('.left-panels');
const workspaceRoot = panels.parentElement;
const loadingScreen = document.getElementById('loading-screen');
let sheetPosition;
function applyViewInsets(insets) {
  stage?.setViewInsets(insets);
  const { left = 0, right = 0, top = 0, bottom = 0, zoom = 1 } = insets ?? {};
  sceneView.style.setProperty('--scene-preview-height', `${100 * zoom}%`);
  sceneView.style.setProperty('--scene-offset-x', `${(left - right) / 2}px`);
  for (const element of [sceneView, loadingScreen]) {
    element.style.setProperty('--scene-offset-y', `${(top - bottom) / 2}px`);
  }
}
function syncViewInsets() {
  if (narrowWorkspace()) {
    const { clientWidth: width, clientHeight: height } = canvas;
    const demo = document.body.classList.contains('is-demo');
    const panel = demo ? workspaceRoot.querySelector('.demo-panels') : panels;
    const playback = sheetPlayback(workspaceRoot);
    const topbar = !demo && workspaceRoot.querySelector('.cr-topbar:not([inert])');
    const pendingSidebar =
      !demo && document.body.matches('.is-loading.is-notebook') && !panel.classList.contains('cr-sidebar');

    let sceneTop = topbar ? topbar.offsetTop + topbar.offsetHeight : 48;
    if (pendingSidebar && !topbar && !document.body.classList.contains('is-studio')) {
      const home = mobileHome();
      sceneTop = home.offsetTop + home.offsetHeight + (mobileDevice ? 0 : home.offsetHeight + 4);
    }
    const aspect = demo ? 1 : (sceneEntry(current)?.mobileMinViewAspect ?? 1);
    const frameHeight = height * Math.max(0.85, aspect * 0.76);
    if (sideBySide.matches) {
      const right = width - (panel?.offsetLeft ?? width);
      const bottom = playback ? height - playback.offsetTop : 0;
      const top = Math.max(54, sceneTop);
      const vertical = (height - top - bottom) / frameHeight;
      const horizontal = (width - right) / (height * aspect);
      applyViewInsets({ top, right, bottom, zoom: Math.max(0.2, Math.min(1, vertical, horizontal)) });
      return;
    }
    const panelTop = pendingSidebar ? Math.round(height * 0.45) : (panel?.offsetTop ?? height * 0.46);
    const visibleTop = playback?.offsetTop ?? panelTop;
    let top = visibleTop;
    let fraction = Math.min(1, Math.max(0, (visibleTop / Math.max(1, height) - 0.46) / 0.49));
    if (sheetPosition && !pendingSidebar) {
      const { half, collapsed } = sheetPosition;
      top = Math.max(visibleTop, half - (panelTop - visibleTop));
      fraction = Math.min(1, Math.max(0, (panelTop - half) / Math.max(1, collapsed - half)));
    }
    const bottom = Math.max(0, height - top);
    const requiredWidth = height * (0.82 - 0.28 * fraction) * aspect;
    const zoom = Math.min(1, width / requiredWidth, Math.max(0.2, (top - sceneTop) / frameHeight));
    applyViewInsets({ top: sceneTop, bottom, zoom });
    return;
  }
  if (demoPlayer) return;
  const panelStyle = getComputedStyle(panels),
    navigationStyle = getComputedStyle(navigation);
  const minAspect =
    sceneEntry(current)?.minViewAspect ?? (document.body.classList.contains('is-authoring') ? 0.64 : 0);
  const insets = minAspect
    ? {
        left: parseFloat(navigationStyle.left) + parseFloat(navigationStyle.width),
        right: parseFloat(panelStyle.right) + parseFloat(panelStyle.width),
      }
    : null;
  if (minAspect && canvas.clientHeight) {
    const availableWidth = Math.max(1, canvas.clientWidth - insets.left - insets.right);
    insets.zoom = Math.min(1, availableWidth / (canvas.clientHeight * minAspect));
  }
  applyViewInsets(insets);
}
workspaceRoot.addEventListener('playbackresize', () => {
  if (narrowWorkspace() && sideBySide.matches) syncViewInsets();
});
const layoutObserver = new ResizeObserver(() => {
  if (!narrowWorkspace() || sideBySide.matches) syncViewInsets();
});
layoutObserver.observe(panels);
layoutObserver.observe(navigation);
workspaceRoot.addEventListener('sheetposition', ({ detail }) => {
  sheetPosition = detail;
  if (narrowWorkspace()) syncViewInsets();
});
window.addEventListener('resize', syncViewInsets);
function updateHandles() {
  const enabled = ready && !!metadata && !!targets && ui.method === 'mouse';
  if (enabled && ui.state.fullKeyboard) stage.showWristMarkers(visual.added ?? visual.bodies, metadata);
  else stage?.setHandles(enabled, targets, moveTarget);
}

function stopInputs() {
  xr.stop();
  phone.stop();
  gesture.stop();
  pendingInputs = {};
}
let selectionRequest = 0;
function select(name, options = {}) {
  if (ready && current === name && !options.demo && notebookSession?.reselect)
    return notebookSession.reselect();
  return loadSelection(name, options);
}
function workspaceEnvironment(entry) {
  return { ...projectEnvironment(entry.config), teleop: canTeleop(entry) };
}
function startNotebook(module, page, generation, name) {
  const createRuntime = ({ entry, physics }) =>
    createNotebookRuntime({ ...workspaceEnvironment(entry), physics });
  return module.createNotebook({
    page,
    stage,
    generation,
    resource: downloadProgress,
    progress: (step, status) => {
      if (generation === id) ui.progress(step, status);
    },
    onError: ui.toast,
    reload: () => loadSelection(name),
    createRuntime,
    async prepareVisual(next) {
      const { visualInputs } = await import('./workspace/bundle.js');
      const source = await visualInputs(next, downloads);
      const model = await stage.loadModel(next.entry.preview, downloads, undefined, source, name);
      try {
        await model.prepareRobots(next.physics.robots);
        return model;
      } catch (error) {
        model.dispose();
        throw error;
      }
    },
    replaceVisual(next, model, cameraChanged) {
      const previous = visual;
      targets = metadata = null;
      pendingInputs = unsentInputs = {};
      visual = model;
      modelName = next.entry.preview;
      if (cameraChanged) stage.setCamera(next.camera.camera);
      stage.setModel(model.scene, { frameCamera: false });
      wristCamerasDirty = true;
      // Keep the old private frame as a still until the new viewport has
      // rendered the selected camera. No readback or new bitmap is needed.
      if (previous !== model) previous.viewport?.show(true);
      const index = workshop.items.findIndex((item) => item.id === name);
      if (index >= 0 && JSON.stringify(workshop.items[index].config) !== JSON.stringify(next.entry.config)) {
        workshop.items[index] = next.entry;
        window.dispatchEvent(new Event('workshopchange'));
      }
      if (previous !== model) return previous.dispose;
    },
    showReset(value) {
      if (generation !== id) return;
      sceneView.classList.toggle('is-resetting', value);
      sceneView.setAttribute('aria-busy', String(value));
      // Start the transitions before model preparation can occupy the next frame.
      if (value && document.timeline.currentTime != null)
        for (const animation of sceneView.getAnimations({ subtree: true })) {
          const target = animation.effect?.target;
          if (
            (target === sceneView || target === resetIndicator) &&
            animation.transitionProperty === 'opacity'
          )
            animation.startTime = document.timeline.currentTime;
        }
    },
    setEffector(name) {
      grippers = name === 'gripper';
      ui.setGrippers(grippers);
    },
    onFrame(frame, meta) {
      if (generation !== id) return;
      if (!frame.targets) return ui.observe(frame.status);
      if (metadata !== meta) {
        metadata = meta;
        xr.setScene(meta);
        phone.setScene(meta, frame.targets);
      }
      updateTeleop(frame);
      pendingInputs = {};
    },
    wristCameras: ui.wristCameras,
    runtime: createRuntime(page),
    sim2real: !observer && !readOnlyDevice,
  });
}

async function loadSelection(
  name,
  { demo = null, demoAssets = null, playerModule = null, immediateLoading = false, startup = false } = {},
) {
  let entry = demo?.page.entry ?? sceneEntry(name);
  if (!entry || !workspaceActive || (!observer && !canOpenOnDevice(name))) {
    demoAssets?.dispose();
    return;
  }
  if (entry.workspace && !demo && !observer) {
    const state = projects.get(name);
    const source = state?.changes.get('playground.json') ?? state?.base?.get('playground.json');
    if (source != null) {
      try {
        entry = configuredEntry(entry, source);
        const index = workshop.items.findIndex((item) => item.id === name);
        if (index >= 0 && JSON.stringify(workshop.items[index].config) !== JSON.stringify(entry.config)) {
          workshop.items[index] = entry;
          window.dispatchEvent(new Event('workshopchange'));
        }
      } catch (error) {
        ui.toast(error.message);
      }
    }
    // Only fetch static code here. No project code runs before the switch.
    for (const bundle of ['notebook', 'page', ...(entry.config.rendering === 'private' ? ['viewport'] : [])])
      void sandboxSource(bundle).catch(() => {});
  }
  const request = ++selectionRequest;
  if (!demo) immediateLoading ||= document.body.classList.contains('workspace-entry');
  const crossCategory = Boolean(current && id > 0 && sceneCategory(current) !== sceneCategory(name));
  let frozen, incoming;
  if (stage?.viewport && !immediateLoading && !demo && !crossCategory) {
    // A slow or closing sandbox must not delay navigation for a GPU readback.
    if (entry.workspace && current !== name && !observer && !projects.get(name)?.base) {
      // Start fetching the next immutable bundle while capturing the outgoing frame.
      incoming = import('./workspace/bundle.js').then(({ projectFor }) => projectFor(entry));
      incoming.catch(() => {});
    }
    const capture = stage.screenshot().catch(() => null);
    frozen = await Promise.race([
      capture,
      new Promise((resolve) => setTimeout(resolve, motion.loadingDelay)),
    ]);
    if (!frozen) void capture.then((bitmap) => bitmap?.close());
    if (request !== selectionRequest) {
      frozen?.close();
      demoAssets?.dispose();
      return;
    }
  }
  const needsStage = !stage;
  const returningToScene = current === name && !!visual;
  const releaseUI = notebookSession?.dispose({ preserveUI: true });
  if (current !== name || demo) idleRobots();
  notebookSession = null;
  grippers = entry.workspace && layout(entry.config)[0]?.effector !== 'hand';
  ui.setReady(false);
  ui.setGrippers(grippers);
  const notebookEntry =
    entry.workspace && !demo && !(observer && entry.teleop) && workspaceEnvironment(entry);
  if (!notebookEntry) releaseSpare();
  const key = demo?.model ?? entry.studio?.scene ?? entry.preview;
  const retainedVisual =
    visual &&
    (current === name || (entry.studio && sceneEntry(current)?.studio)) &&
    !demo &&
    !notebookEntry &&
    !visual.viewport &&
    scenes[modelName] &&
    scenes[key] &&
    resourceIdentity(modelResources(modelName)) === resourceIdentity(modelResources(key))
      ? visual
      : null;
  downloads.cancel();
  demoRequest?.abort();
  demoRequest = null;

  demoPlayer?.dispose();
  demoPlayer = null;
  if (!demo) {
    demoLoading = null;
    ui.endDemo();
  }
  current = name;
  useWorkshopDecorations(sceneCategory(name) === workshop);
  if (entry.teleop === false || demo) stopInputs();
  const loadingStarted = performance.now();
  sceneView.classList.remove('is-resetting');
  sceneView.removeAttribute('aria-busy');
  const generation = ++id;
  const modelProgress = demo
    ? undefined
    : (status) => {
        if (generation === id) ui.progress('model', status);
      };
  let preparing = true;
  if (!immediateLoading) document.body.classList.remove('is-loading', 'workspace-entry');
  const switching = !demo && !immediateLoading;
  document.body.classList.toggle('is-switching', switching);
  cancelSceneReveal();
  if (switching) {
    captureScene(frozen);
    fadeCanvas.style.opacity = '1';
  } else {
    frozen?.close();
    fadeCanvas.style.opacity = '';
  }
  ui.cancelLoadingExit();
  function showPreview(available) {
    if (!available || generation !== id || !preparing) return;
    syncViewInsets();
    preview.getBoundingClientRect();
    preview.classList.add('visible');
  }
  function prepareView(key) {
    const useCatalog = scenes[key] && !(notebookEntry && projects.get(name)?.imported);
    if (useCatalog) stage.setCamera(scenes[key].camera);
    if (immediateLoading) return;
    const placeholder =
      retainedVisual || !scenes[key] ? Promise.resolve(false) : preparePreview(key, generation);
    const showLoading = () => {
      if (generation !== id || !preparing) return;
      fadeCanvas.style.opacity = '';
      ui.showLoading();
      document.body.classList.remove('is-switching');
      ui.prepareSceneLayout(entry, !!notebookEntry);
      syncViewInsets();
      void placeholder.then(showPreview);
    };
    if (crossCategory) showLoading();
    else setTimeout(showLoading, Math.max(0, motion.loadingDelay - (performance.now() - loadingStarted)));
  }
  function progress(step, status = 'done') {
    if (!demo && generation === id) ui.progress(step, status);
  }
  async function enterScene(nextVisual, key, commitPanel, apply = () => {}, interactive = false) {
    if (generation !== id) return false;
    preparing = false;
    commitPanel();
    syncViewInsets();
    apply();
    stage?.setModel(nextVisual?.scene ?? null, { frameCamera: false, studio: !!entry.studio });
    if (stage?.viewport) await stage.present();
    if (generation !== id) return false;
    revealModel();
    visual = nextVisual;
    modelName = key;
    progress('ready');
    ui.loaded(interactive);
    return true;
  }
  ready = false;
  ui.holdInputs();
  ui.wristCameras.setScene(null);
  phone.setScene(null, null);
  gesture.hold();
  xr.setScene(null);
  stage?.setTick(null);
  stage?.setHandles(false);
  stage?.setModel(null);
  releaseLoading();
  clearPreview();
  if (immediateLoading) {
    document.body.classList.add('workspace-entry');
    ui.prepareSceneLayout(entry, !!notebookEntry);
    if (scenes[key] && !retainedVisual && !(notebookEntry && projects.get(name)?.imported))
      void preparePreview(key, generation).then(showPreview);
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
  let pendingVisual,
    failed = false;
  const discardVisual = () => {
    if (pendingVisual !== visual) pendingVisual?.dispose();
    pendingVisual = null;
  };
  releaseLoading = discardVisual;
  function cancelPreparation() {
    preparing = false;
    failed = true;
    discardVisual();
  }
  async function prepareVisual(key, source) {
    const model = retainedVisual || (await stage.loadModel(key, downloads, modelProgress, source, name));
    if (failed || generation !== id) {
      if (!retainedVisual) model.dispose();
      throw new DOMException(msg.loading.changed, 'AbortError');
    }
    pendingVisual = model;
    modelProgress?.('done');
    return model;
  }
  ui.select(entry, releaseUI, !demo && (notebookEntry || entry.studio));
  const needsTeleop = entry.teleop && !demo && !readOnlyDevice && xr === idle;
  if (!demo) {
    const steps = loadingPlan(entry, {
      workspace: startup,
      stage: needsStage,
      teleop: needsTeleop,
      observer,
      workerStarted: worker && workerStarted,
    });
    const resources = {};
    if (notebookEntry || entry.studio) {
      const { simulation, ik } = simulationResources(notebookEntry || entry.studio);
      resources.simulation = simulation.filter((key) => key !== 'jolt');
      if (ik) resources.ik = ik;
      if (simulation.includes('jolt')) resources.particles = ['jolt'];
    } else {
      resources.simulation = ['mujoco', ...scenePhysicsFiles(key)];
      resources.ik = runtimeResources.filter((name) => name !== 'mujoco');
      for (const group of scenePhysicsGroups(key, name)) resources[group.id] = group.resources;
    }
    if (scenes[key] && !retainedVisual && !notebookEntry) resources.model = modelResources(key);
    for (const step of steps) step.resources = resources[step.id] ?? [];
    ui.loading(steps, immediateLoading);
    if (startup) progress('workspace');
  }
  const bundle = notebookEntry && import('./workspace/bundle.js');
  const sceneModule = demo
    ? null
    : notebookEntry
      ? bundle.then(async (module) =>
          module.loadProject(
            sceneEntry(name),
            (file) => {
              if (generation === id) ui.resource(file, 'scene');
            },
            { current: await incoming },
          ),
        )
      : entry.workspace
        ? import('./workspace/project.js').then((module) => module.readIntroduction(entry))
        : entry.load();
  const panel = !demo && ui.scenePanel(sceneModule, !!notebookEntry, entry);
  const authoringModule = demo
    ? null
    : entry.studio
      ? entry.loadStudio()
      : notebookEntry
        ? import('./notebook/index.js')
        : null;
  if (!demo) {
    void Promise.all([panel, authoringModule]).then(
      () => progress('scene'),
      () => {},
    );
  }
  function discardSelection() {
    cancelPreparation();
    demoAssets?.dispose();
    if (notebookEntry)
      void sceneModule.then(
        (page) => page.disposeModules(),
        () => {},
      );
  }
  if (needsStage || needsTeleop) {
    try {
      await Promise.all([
        needsStage && ensureStage().then(() => progress('stage')),
        needsTeleop && ensureTeleop().then(() => progress('teleop')),
      ]);
    } catch (error) {
      discardSelection();
      if (request === selectionRequest) failScene(error);
      return;
    }
    if (request !== selectionRequest) return discardSelection();
  }
  if (!demo) prepareView(key);
  setWorkspaceURL(name, Boolean(demo));
  workerWait?.reject(new DOMException(msg.loading.changed, 'AbortError'));
  workerWait = null;
  if (demo) {
    worker?.terminate();
    worker = null;
    let playerAssets = demoAssets;
    releaseLoading = () => {
      discardVisual();
      playerAssets?.dispose();
      playerAssets = null;
    };
    try {
      const source = await (await import('./workspace/bundle.js')).visualInputs(demo.page, downloads);
      const model = await prepareVisual(key, source);
      if (generation !== id) return;
      if (demo.frames[0].poses.length !== model.bodies.length * 7) throw Error(msg.loading.modelChanged);
      model.update(demo.frames[0]);
      preparing = false;
      stage.setModel(model.scene, { frameCamera: false });
      if (stage.viewport) await stage.present();
      if (generation !== id) return;
      visual = model;
      modelName = key;
      pendingVisual = null;
      playerAssets = null;
      presentDemo(demo, playerModule, demoAssets, returningToScene);
    } catch (error) {
      cancelPreparation();
      if (generation === id) failScene(error);
    }
    return;
  }
  if (entry.studio || notebookEntry) {
    worker?.terminate();
    worker = null;
    const studio = entry.studio;
    let client;
    async function startClient() {
      const [module, page] = await Promise.all([authoringModule, sceneModule]);
      if (failed) return;
      if (generation !== id) return discardSelection();
      if (studio) {
        client = module.createStudio({
          page,
          stage,
          generation,
          resource: downloadProgress,
          progress,
          onError: ui.toast,
          environment: studio,
        });
      } else {
        stage.setCamera(page.camera.camera);
        client = startNotebook(module, page, generation, name);
      }
      notebookSession = client;
      const display = async () => {
        const model = await prepareVisual(key, await (await bundle).visualInputs(page, downloads));
        await model.prepareRobots(page.physics.robots);
        return model;
      };
      const [, model] = await Promise.all([client.ready, !studio && display()]);
      return { page, model };
    }
    try {
      const [session, studioModel, commitPanel] = await Promise.all([
        startClient(),
        studio && prepareVisual(key),
        panel,
      ]);
      if (!session) return;
      const { page } = session;
      const nextVisual = studioModel || session.model;
      if (generation !== id) return;
      progress('ready', 0.4);
      const mountPanel = () => commitPanel(() => client.mount(ui.authoringPanels()));
      if (!(await enterScene(nextVisual, key, mountPanel, () => client.attach(nextVisual)))) return;
      if (generation !== id) return;
      pendingVisual = null;
      ready = true;
      if (!studio) ui.setReady(true);
      const result = await client.enableInputs?.();
      if (!observer && !result?.error && !navigator.connection?.saveData) {
        // Let the first interactive frame paint before starting low-priority I/O.
        requestAnimationFrame(() => {
          if (generation === id && ready) downloads.prefetch(pythonResources(notebookEntry || studio));
        });
      }
      return result;
    } catch (error) {
      if (client) cancelPreparation();
      else discardSelection();
      if (generation === id) {
        notebookSession?.dispose();
        notebookSession = null;
        failScene(error);
      }
    }
    return;
  }
  ensureWorker();
  try {
    const physical = new Promise((resolve, reject) => {
      workerWait = { id: generation, resolve, reject };
    });
    worker.postMessage({ type: 'load', id: generation, name: key, sceneId: name });
    const [nextVisual, first, commitPanel] = await Promise.all([prepareVisual(key), physical, panel]);
    if (generation !== id) return;
    if (!(await enterScene(nextVisual, key, commitPanel, () => nextVisual.update(first), true))) return;
    pendingVisual = null;
    metadata = first.metadata;
    targets = first.targets;
    snapshot = first;
    ui.configureSimulation(metadata.simulation);
    ready = true;
    ui.wristCameras.setScene(metadata.wristCameras);
    ui.observe(first.status);
    xr.setScene(metadata);
    phone.setScene(metadata, targets);
    phone.setPaused(first.status.paused);
    gesture.setPaused(first.status.paused);
    updateHandles();
    stage?.setTick(draw);
    worker.postMessage({ type: 'activate', id });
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
  if (data.type === 'started') ui.progress('worker', 'done');
  else if (data.type === 'download') downloadProgress(data);
  else if (data.type === 'progress') ui.progress(data.step, data.status);
  else if (data.type === 'loaded') {
    workerWait?.resolve(data);
    workerWait = null;
  } else if (data.type === 'error') {
    if (workerWait) {
      workerWait.reject(new Error(data.message));
      workerWait = null;
    } else failScene(new Error(data.message));
  } else if (data.type === 'snapshot') {
    snapshot = data;
    if (data.ticked) framePending = false;
    stage.invalidate();
  }
}
function onWorkerError(event) {
  const error = new Error(event.message || msg.loading.solverFailed);
  worker?.terminate();
  worker = null;
  if (workerWait) {
    workerWait.reject(error);
    workerWait = null;
  } else failScene(error);
}
function failScene(error) {
  releaseSpare();
  downloads.cancel();
  demoRequest?.abort();
  demoLoading = null;
  demoPlayer?.dispose();
  demoPlayer = null;
  ui.endDemo();
  ready = false;
  framePending = false;
  pendingInputs = {};
  worker?.postMessage({ type: 'stop', id });
  phone.setScene(null, null);
  gesture.hold();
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
  const buffers = frame
    ? {
        poses: frame.poses,
        qpos: frame.qpos,
        skins: frame.skins,
        field: frame.field,
        sceneRevision: frame.sceneRevision,
      }
    : {};
  const transfer = frame
    ? [
        frame.poses.buffer,
        ...(frame.qpos ? [frame.qpos.buffer] : []),
        ...frame.skins.map((skin) => skin.buffer),
        ...(frame.field ? [frame.field.values.buffer] : []),
      ]
    : [];
  worker.postMessage({ type: 'tick', id, ...buffers }, transfer);
  pendingInputs = {};
}
function draw() {
  if (!ready) return;
  if (!snapshot) {
    requestFrame();
    return;
  }
  const frame = snapshot;
  snapshot = null;
  visual.update(frame);
  updateTeleop(frame);
  if (frame.status.paused) stage?.setTick(null);
  requestFrame(frame);
}

function updateTeleop(frame) {
  targets = frame.targets;
  for (const input of Object.values(pendingInputs))
    if (input.type === 'target') targets[input.side] = input.pose;
  const worldToStation = stage.updateTeleopFrame(frame.poses, metadata);
  xr.updateFrame(frame, worldToStation);
  observer?.snapshot(frame);
  phone.updateTargets(targets);
  phone.setPaused(frame.status.paused);
  gesture.setPaused(frame.status.paused);
  updateHandles();
  ui.observe(frame.status);
}

function presentDemo(data, module, assets, returningToScene) {
  const container = ui.beginDemo();
  if (narrowWorkspace()) syncViewInsets();
  const mounts = data.page.info.wristCameras;
  demoPlayer = module.createDemoPlayer({
    data,
    stage,
    visual,
    container,
    exit: () => exitDemo(returningToScene),
    assets,
    syncViewInsets,
    camera: data.page.camera.camera,
    wristControls: mounts?.some(Boolean) ? ui.wristCameras.demoControls : '',
    refreshWristCameras() {
      wristCamerasDirty = true;
    },
  });
  ui.wristCameras.setDemoPanel(container, mounts);
  demoPlayer.tick();
  stage.update();
  demoPlayer.play();
}
async function exitDemo(returningToScene) {
  if (!demoPlayer) return;
  const generation = id;
  demoPlayer.dispose();
  demoPlayer = null;
  await ui.endDemo(true);
  if (generation !== id) return;
  syncViewInsets();
  await select(current, { immediateLoading: !returningToScene });
}
async function startDemo(name) {
  if (!workspaceActive || !demoFor(name) || demoPlayer) return;
  ui.cancelLoadingExit();
  demoRequest?.abort();
  const request = new AbortController();
  demoRequest = request;
  const generation = id;
  const files = new Map(
    controllerResources.map((key) => [
      key,
      { loaded: 0, size: manifest[key].size, done: false, cached: null },
    ]),
  );
  let page;
  let record = { loaded: 0, total: 0 },
    assets;
  function progress() {
    const values = [...files.values()],
      network = values.filter((file) => file.cached !== true);
    const total = record.total + network.reduce((sum, file) => sum + file.size, 0),
      loaded = record.loaded + network.reduce((sum, file) => sum + file.loaded, 0);
    if (request.signal.aborted || demoLoading !== loading) return;
    const known = record.total && values.every((file) => file.cached !== null);
    ui.demoProgress(known ? Math.min(99, (loaded / total) * 100) : 0, [
      !!record.done,
      values.every((file) => file.done),
      false,
    ]);
  }
  const loading = {
    resource(file) {
      if (files.has(file.key)) {
        files.set(file.key, file);
        progress();
      }
    },
  };
  demoLoading = loading;
  try {
    ui.demoPending(true);
    await ensureStage();
    if (request.signal.aborted || generation !== id) return;
    const { loadProject } = await import('./workspace/bundle.js');
    page = await loadProject(sceneEntry(name), downloadProgress, {
      demo: true,
      current: notebookSession?.project,
    });
    if (request.signal.aborted || generation !== id) return;
    const camera = stage.transitionCamera(page.camera.camera);
    const moduleTask = import('./demos/player.js');
    const assetsTask = moduleTask
      .then((module) => module.loadControllers(downloads))
      .then((value) => {
        if (request.signal.aborted) value.dispose();
        else assets = value;
        return value;
      });
    const [data, module] = await Promise.all([
      loadDemo(page, request.signal, (value) => {
        record = value;
        progress();
      }),
      moduleTask,
      assetsTask,
      camera,
    ]);
    if (request.signal.aborted || generation !== id) return;
    const owned = assets;
    assets = null;
    data.page = page;
    await select(name, { demo: data, demoAssets: owned, playerModule: module });
    if (demoPlayer) page = null;
  } catch (error) {
    request.abort();
    if (demoRequest === request && generation === id) {
      await ui.endDemo(true);
      if (demoRequest !== request || generation !== id) return;
      if (error.name !== 'AbortError') {
        ui.toast(error.message);
        if (!visual) void select(name);
      }
    }
  } finally {
    assets?.dispose();
    page?.disposeModules();
    if (demoRequest === request) demoRequest = null;
    if (demoLoading === loading) {
      demoLoading = null;
      ui.demoPending(false);
    }
  }
}

function drawWristCameras(revision) {
  if ((!ready && !demoPlayer && !notebookSession) || !visual) return;
  const { views, level } = ui.wristCameras;
  wristCameraView.update(visual, views, level, revision, wristCamerasDirty);
  wristCamerasDirty = false;
}
async function openWorkspace(name, demo, { immediateLoading = false, startup = false } = {}) {
  if (demo && demoFor(name)) {
    if (workspaceActive && (!ready || current !== name || demoPlayer || demoRequest)) leaveWorkspace();
    workspaceActive = true;
    await startDemo(name);
    return;
  }
  if (!workspaceActive) {
    workspaceActive = true;
    current = null;
  }
  const request = selectionRequest + 1;
  try {
    await select(name, { immediateLoading, startup });
  } catch (error) {
    if (workspaceActive && request === selectionRequest) failScene(error);
  }
}

function leaveWorkspace({ preserveUI = false } = {}) {
  if (!workspaceActive) return;
  workspaceActive = false;
  releaseSpare();
  sceneView.classList.remove('is-resetting');
  sceneView.removeAttribute('aria-busy');
  selectionRequest++;
  id++;
  ready = false;
  framePending = false;
  pendingInputs = {};
  unsentInputs = {};
  workerWait?.reject(new DOMException(msg.loading.back, 'AbortError'));
  workerWait = null;

  demoRequest?.abort();
  demoRequest = null;
  demoLoading = null;
  downloads.cancel();
  stage?.setTick(null);
  if (stage && visual && !stage.viewport) {
    captureScene();
    fadeCanvas.style.opacity = '1';
  }
  cancelSceneReveal();
  demoPlayer?.dispose();
  demoPlayer = null;
  const releaseUI = notebookSession?.dispose({ preserveUI });
  idleRobots();
  notebookSession = null;
  worker?.terminate();
  worker = null;
  xr.stop();
  xr.setScene(null);
  phone.stop();
  phone.setScene(null, null);
  gesture.stop();
  ui.wristCameras.setScene(null);
  stage?.setHandles(false);
  stage?.setModel(null);
  releaseLoading();
  releaseLoading = () => {};
  clearPreview();
  visual?.dispose();
  visual = null;
  current = modelName = metadata = targets = snapshot = null;
  useWorkshopDecorations(false);
  if (preserveUI)
    return () => {
      releaseUI?.();
      ui.leave();
    };
  ui.leave();
}

if (observer) {
  const params = new URLSearchParams(location.search);
  void openWorkspace(routeScene(params) || firstScene, params.has('demo'));
}
window.addEventListener('pageshow', (event) => {
  if (event.persisted && ui.method === 'gesture') ui.setMethod('gesture');
});
window.addEventListener('pagehide', (event) => {
  gesture.stop();
  if (!event.persisted) {
    layoutObserver.disconnect();
    releaseSpare();
    downloads.cancel();
    ready = false;
    demoPlayer?.dispose();
    demoRequest?.abort();
    worker?.terminate();
    notebookSession?.dispose();
    xr.dispose();
    phone.dispose();
    visual?.dispose();
    ui.wristCameras.dispose();
    wristCameraView?.dispose();
    stage?.captureCamera?.dispose();
    stage?.dispose();
  }
});
export const app = {
  get stage() {
    return stage;
  },
  select,
  open: openWorkspace,
  leave: leaveWorkspace,
  pauseRendering() {
    stage?.setTick(null);
    notebookSession?.suspendMotion?.();
  },
  navigation({ exploreURL, update }) {
    updateWorkspaceURL = update;
    ui.setExploreURL(exploreURL);
  },
  command,
  ui,
  get xr() {
    return xr;
  },
  startDemo,
  get ready() {
    return ready;
  },
  get scene() {
    return current;
  },
  get modelName() {
    return modelName;
  },
  get targets() {
    return targets;
  },
  get metadata() {
    return metadata;
  },
  get visual() {
    return visual;
  },
  moveTarget,
};
