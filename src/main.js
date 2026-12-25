import { coverPath } from '../resources/workshop/archive.mjs';
import { motion } from './ui/lite-motion.js';
import { locale, msg } from './locales/index.js';
import { handSkill } from './teleop/hand-skills.js';
import './ui/workspace.css';
import { createUI } from './ui/workspace.js';
import { projects } from './workspace/store.js';
import { layout } from './workspace/layout.js';
import { configuredEntry, projectEnvironment } from './workspace/config.js';
import { workshop, sceneEntry, sceneCategory, firstScene } from './scenes/index.js';
import { loadDemo, demoFor, controllerResources } from './demos/index.js';
import { currentTheme, observeTheme } from './ui/theme.js';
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
import { notebookResources } from './notebook/environment.js';
import { idleRobots } from './sim2real/session.js';
import { loadingPlan } from './ui/loading-screen.js';
import {
  canOpenOnDevice,
  mobileDevice,
  mobileWorkspace,
  sideBySide,
  sheetPlayback,
} from './ui/mobile-layout.js';

const canvas = document.querySelector('#scene');
const sceneView = document.querySelector('#scene-view');
sceneView.style.setProperty('--scene-transition-duration', `${motion.scene.duration}ms`);
let stage,
  loadModel,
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
  url.searchParams.set('scene', name);
  if (demo) url.searchParams.set('demo', '1');
  else url.searchParams.delete('demo');
  history.replaceState(history.state, '', url);
}
async function ensureStage() {
  if (stage || !workspaceActive) return;
  const [scene, { createCameraCapture }, { createWristCameraView }] = await Promise.all([
    import('./rendering/stage.js'),
    import('./notebook/camera.js'),
    import('./rendering/wrist-camera-view.js'),
  ]);
  if (stage || !workspaceActive) return;
  stage = scene.createStage(canvas, { afterRender: drawWristCameras, onResize: syncViewInsets });
  syncViewInsets();
  loadModel = (key, downloads, progress, project, sceneId) =>
    scene.loadModel(key, downloads, progress, stage.invalidate, project, sceneId);
  stage.captureCamera = createCameraCapture(stage);
  wristCameraView = createWristCameraView(stage, ui.toast);
}
async function ensureTeleop() {
  const [{ createXR }, { createPhone }, { createGestureDesktop }] = await Promise.all([
    import('./teleop/xr.js'),
    import('./phone/desktop.js'),
    import('./gesture/desktop.js'),
  ]);
  if (xr !== idle || !workspaceActive) return;
  xr = createXR(xrOptions);
  phone = createPhone(phoneOptions);
  gesture = createGestureDesktop(gestureOptions);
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
function releasePreview() {
  if (!preview.classList.contains('visible') || motion.reduced()) {
    clearPreview();
    return;
  }
  previewName = null;
  const request = ++previewRequest;
  preview.classList.remove('visible');
  const fade = preview.getAnimations().find(({ transitionProperty }) => transitionProperty === 'opacity');
  const clear = () => {
    if (request === previewRequest) clearPreview();
  };
  if (fade) void fade.finished.then(clear, clear);
  else clear();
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
function captureScene() {
  if (!stage) return;
  fadeCanvas.width = canvas.width;
  fadeCanvas.height = canvas.height;
  stage.renderFrame();
  fadeContext.drawImage(canvas, 0, 0);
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

function revealModel(nextVisual, apply, studio) {
  const loading = document.body.classList.contains('is-loading');
  apply();
  stage?.setModel(nextVisual?.scene ?? null, { frameCamera: false, studio });
  if (loading) return;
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
  notebookSession,
  notebookRuntime;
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
    releasePreview,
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
let sheetPosition;
function applyViewInsets(insets) {
  stage?.setViewInsets(insets);
  const { left = 0, right = 0, top = 0, bottom = 0, zoom = 1 } = insets ?? {};
  sceneView.style.setProperty('--scene-preview-height', `${100 * zoom}%`);
  sceneView.style.setProperty('--scene-offset-x', `${(left - right) / 2}px`);
  sceneView.style.setProperty('--scene-offset-y', `${(top - bottom) / 2}px`);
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
    // The notebook toolbar is mounted after the first model frame. Its SIM/REAL
    // switch uses a second row on narrow desktops.
    let sceneTop = topbar ? topbar.offsetTop + topbar.offsetHeight : 48;
    if (pendingSidebar && !topbar && !document.body.classList.contains('is-studio')) {
      const catalog = workspaceRoot.querySelector('.mobile-catalog-open');
      sceneTop =
        catalog.offsetTop +
        catalog.offsetHeight +
        (readOnlyDevice || observer ? 0 : catalog.offsetHeight + 4);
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
function startNotebook(module, page, generation, name) {
  const runtime = module.createNotebookRuntime({
    ...projectEnvironment(page.entry.config),
    physics: page.physics,
  });
  const client = module.createNotebook({
    page,
    stage,
    generation,
    resource: downloadProgress,
    progress: (step, status) => {
      if (generation === id) ui.progress(step, status);
    },
    onError: ui.toast,
    async reload(preparedPage, current) {
      if (!preparedPage) return loadSelection(name);
      const next = startNotebook(module, preparedPage, generation + 1, name);
      try {
        await next.client.ready;
        if (generation !== id || !current()) throw Error('Scene changed during reload');
      } catch (error) {
        next.client.dispose();
        next.runtime.dispose();
        throw error;
      }
      return loadSelection(name, { prepared: next });
    },
    setEffector(name) {
      grippers = name === 'gripper';
      ui.setGrippers(grippers);
    },
    onFrame(frame, meta) {
      if (generation !== id || !frame.targets) return;
      if (metadata !== meta) {
        metadata = meta;
        xr.setScene(meta);
        phone.setScene(meta, frame.targets);
      }
      updateTeleop(frame);
      pendingInputs = {};
    },
    wristCameras: ui.wristCameras,
    runtime,
    sim2real: !observer && !readOnlyDevice,
  });
  return { runtime, client, page };
}

async function loadSelection(
  name,
  {
    prepared,
    demo = null,
    demoAssets = null,
    playerModule = null,
    immediateLoading = false,
    startup = false,
  } = {},
) {
  const preparedPage = prepared?.page;
  let entry = demo?.page.entry ?? sceneEntry(name);
  if (!entry || !workspaceActive || (!observer && !canOpenOnDevice(name))) {
    prepared?.client.dispose();
    prepared?.runtime.dispose();
    demoAssets?.dispose();
    return;
  }
  const readOnlyTeleop = readOnlyDevice && entry.teleop;
  if (entry.workspace && !demo && !observer && !readOnlyTeleop) {
    const state = projects.get(name);
    const source = state?.changes.get('playground.json') ?? state?.base?.get('playground.json');
    if (source != null) {
      try {
        entry = preparedPage?.entry ?? configuredEntry(entry, source);
        const index = workshop.items.findIndex((item) => item.id === name);
        if (index >= 0 && JSON.stringify(workshop.items[index].config) !== JSON.stringify(entry.config)) {
          workshop.items[index] = entry;
          window.dispatchEvent(new Event('workshopchange'));
        }
      } catch (error) {
        ui.toast(error.message);
      }
    }
  }
  const request = ++selectionRequest;
  const needsStage = !stage;
  const returningToScene = current === name && !!visual;
  if (!demo) immediateLoading ||= document.body.classList.contains('workspace-entry');
  const crossCategory = Boolean(current && id > 0 && sceneCategory(current) !== sceneCategory(name));
  const releaseUI = notebookSession?.dispose({ preserveUI: true });
  if (current !== name || demo) idleRobots();
  notebookSession = null;
  grippers = entry.workspace && layout(entry.config)[0]?.effector !== 'hand';
  ui.setReady(false);
  ui.setGrippers(grippers);
  const notebookEntry =
    entry.workspace &&
    !demo &&
    !readOnlyTeleop &&
    !(observer && entry.teleop) &&
    projectEnvironment(entry.config);
  notebookRuntime?.dispose();
  notebookRuntime = null;
  const key = demo?.model ?? entry.studio?.scene ?? entry.preview;
  const retainedVisual =
    visual &&
    (current === name || (entry.studio && sceneEntry(current)?.studio)) &&
    !demo &&
    !notebookEntry &&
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
  if (entry.teleop === false || demo) stopInputs();
  const loadingStarted = performance.now();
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
    captureScene();
    fadeCanvas.style.opacity = '1';
  } else fadeCanvas.style.opacity = '';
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
      ui.prepareSceneLayout(name, !!notebookEntry, entry);
      syncViewInsets();
      void placeholder.then(showPreview);
    };
    if (crossCategory) showLoading();
    else setTimeout(showLoading, Math.max(0, motion.loadingDelay - (performance.now() - loadingStarted)));
  }
  function progress(step, status = 'done') {
    if (!demo && generation === id) ui.progress(step, status);
  }
  function enterScene(nextVisual, key, commitPanel, apply = () => {}, interactive = false) {
    if (generation !== id) return false;
    preparing = false;
    commitPanel();
    syncViewInsets();
    revealModel(nextVisual, apply, !!entry.studio);
    if (generation !== id) return false;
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
    ui.prepareSceneLayout(name, !!notebookEntry, entry);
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
    const model = retainedVisual || (await loadModel(key, downloads, modelProgress, source, name));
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
      readOnly: readOnlyTeleop,
      observer,
      workerStarted: worker && workerStarted,
    });
    const resources = {};
    if (notebookEntry || entry.studio) {
      const { simulation, ik } = notebookResources(notebookEntry || entry.studio);
      resources.simulation = simulation.filter((key) => key !== 'jolt');
      if (ik) resources.ik = ik;
      if (simulation.includes('jolt')) resources.particles = ['jolt'];
    } else if (!readOnlyTeleop) {
      resources.simulation = ['mujoco', ...scenePhysicsFiles(key)];
      resources.ik = runtimeResources.filter((name) => name !== 'mujoco');
      for (const group of scenePhysicsGroups(key, name)) resources[group.id] = group.resources;
    }
    if (scenes[key] && !retainedVisual && !notebookEntry) resources.model = modelResources(key);
    for (const step of steps) step.resources = resources[step.id] ?? [];
    ui.loading(steps, immediateLoading);
    if (startup) progress('workspace');
    if (prepared) {
      for (const id of ['worker', 'simulation', 'particles', 'ik']) progress(id);
    }
  }
  const bundle = notebookEntry && import('./workspace/bundle.js');
  const sceneModule = demo
    ? null
    : preparedPage
      ? Promise.resolve(preparedPage)
      : notebookEntry
        ? bundle.then((module) =>
            module.loadProject(sceneEntry(name), (file) => {
              if (generation === id) ui.resource(file, 'scene');
            }),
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
  if (needsStage || needsTeleop) {
    try {
      await Promise.all([
        needsStage && ensureStage().then(() => progress('stage')),
        needsTeleop && ensureTeleop().then(() => progress('teleop')),
      ]);
    } catch (error) {
      prepared?.client.dispose();
      prepared?.runtime.dispose();
      demoAssets?.dispose();
      if (request === selectionRequest) failScene(error);
      return;
    }
    if (request !== selectionRequest) {
      prepared?.client.dispose();
      prepared?.runtime.dispose();
      demoAssets?.dispose();
      return;
    }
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
      visual = model;
      modelName = key;
      pendingVisual = null;
      playerAssets = null;
      await presentDemo(demo, playerModule, demoAssets, generation, returningToScene);
    } catch (error) {
      cancelPreparation();
      if (generation === id) failScene(error);
    }
    return;
  }
  if (entry.studio || notebookEntry) {
    worker?.postMessage({ type: 'stop', id });
    const studio = entry.studio;
    async function startClient() {
      const [module, page] = await Promise.all([authoringModule, sceneModule]);
      if (failed || generation !== id) {
        page.disposeModules?.();
        return;
      }
      let client;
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
        const next = prepared ?? startNotebook(module, page, generation, name);
        notebookRuntime = next.runtime;
        client = next.client;
      }
      notebookSession = client;
      const display = async () => prepareVisual(key, await (await bundle).visualInputs(page, downloads));
      const [, model] = await Promise.all([client.ready, !studio && display()]);
      return { client, page, model };
    }
    try {
      const [session, studioModel, commitPanel] = await Promise.all([
        startClient(),
        studio && prepareVisual(key),
        panel,
      ]);
      if (!session) return;
      const { client, page } = session;
      const nextVisual = studioModel || session.model;
      if (generation !== id) {
        client.dispose();
        return;
      }
      progress('ready', 0.4);
      if (!studio) await nextVisual.prepareRobots(page.physics.robots);
      if (generation !== id) {
        client.dispose();
        return;
      }
      const mountPanel = () => commitPanel(() => client.mount(ui.authoringPanels()));
      if (!enterScene(nextVisual, key, mountPanel, () => client.attach(nextVisual))) return;
      pendingVisual = null;
      ready = true;
      if (!studio) ui.setReady(true);
      return await client.enableInputs?.();
    } catch (error) {
      cancelPreparation();
      if (generation === id) {
        notebookSession?.dispose();
        notebookSession = null;
        failScene(error);
      }
      if (prepared) throw error;
    }
    return;
  }
  if (readOnlyTeleop) {
    worker?.terminate();
    worker = null;
    try {
      const [nextVisual, commitPanel] = await Promise.all([prepareVisual(key), panel]);
      if (!enterScene(nextVisual, key, commitPanel, () => nextVisual.reset())) return;
      pendingVisual = null;
    } catch (error) {
      cancelPreparation();
      if (generation === id) failScene(error);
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
    if (!enterScene(nextVisual, key, commitPanel, () => nextVisual.update(first), true)) return;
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
    worker.postMessage({ type: 'backend', id, value: ui.state.backend });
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

async function presentDemo(data, module, assets, generation, returningToScene) {
  if (generation !== id) {
    assets.dispose();
    return;
  }
  demoLoading?.complete();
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
  let record = { loaded: 0, total: 0, done: false },
    prepared = false,
    timer,
    assets;
  function progress() {
    const values = [...files.values()],
      network = values.filter((file) => file.cached !== true);
    const total = record.total + network.reduce((sum, file) => sum + file.size, 0),
      loaded = record.loaded + network.reduce((sum, file) => sum + file.loaded, 0);
    ui.demoProgress(
      prepared
        ? 100
        : record.total && values.every((file) => file.cached !== null)
          ? Math.min(99, (loaded / total) * 100)
          : 0,
      [record.done, values.every((file) => file.done), prepared],
    );
  }
  const loading = {
    resource(file) {
      if (files.has(file.key)) {
        files.set(file.key, file);
        progress();
      }
    },
    complete() {
      prepared = true;
      progress();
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
    timer = setTimeout(() => {
      if (!request.signal.aborted) {
        ui.prepareDemo();
        progress();
      }
    }, 180);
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
    clearTimeout(timer);
    if (!document.querySelector('#demo-panel')) {
      ui.prepareDemo();
      progress();
    }
    const owned = assets;
    assets = null;
    data.page = page;
    await select(name, { demo: data, demoAssets: owned, playerModule: module });
    if (demoPlayer) page = null;
  } catch (error) {
    request.abort();
    if (generation === id) {
      await ui.endDemo(true);
      if (error.name !== 'AbortError') {
        ui.toast(error.message);
        if (!visual) void select(name);
      }
    }
  } finally {
    clearTimeout(timer);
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
  if (stage && visual) {
    captureScene();
    fadeCanvas.style.opacity = '1';
  }
  cancelSceneReveal();
  demoPlayer?.dispose();
  demoPlayer = null;
  const releaseUI = notebookSession?.dispose({ preserveUI });
  idleRobots();
  notebookSession = null;
  notebookRuntime?.dispose();
  notebookRuntime = null;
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
  if (preserveUI)
    return () => {
      releaseUI?.();
      ui.leave();
    };
  ui.leave();
}

if (observer) {
  const params = new URLSearchParams(location.search);
  void openWorkspace(sceneEntry(params.get('scene'))?.id || firstScene, params.has('demo'));
}
window.addEventListener('pageshow', (event) => {
  if (event.persisted && ui.method === 'gesture') ui.setMethod('gesture');
});
window.addEventListener('pagehide', (event) => {
  gesture.stop();
  if (!event.persisted) {
    layoutObserver.disconnect();
    downloads.cancel();
    ready = false;
    demoPlayer?.dispose();
    demoRequest?.abort();
    worker?.terminate();
    notebookSession?.dispose();
    notebookRuntime?.dispose();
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
