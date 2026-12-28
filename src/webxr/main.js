import { locale, msg } from '../locales/index.js';
import { handSkill } from '../teleop/hand-skills.js';
import './style.css';
import {
  Box3,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  Matrix4,
  Quaternion,
  Vector3,
} from 'three';
import { createStage } from '../rendering/stage.js';
import { entries as catalogEntries } from '../scenes/index.js';
import { Downloads } from '../scenes/downloads.js';
import { loadProject, projectFor, visualInputs } from '../workspace/bundle.js';
import { layout } from '../workspace/layout.js';
import { projectEnvironment } from '../workspace/config.js';
import { createNotebookRuntime } from '../notebook/runtime.js';
import { renderEnvironment } from '../notebook/environment-view.js';
import { controllerResource, loadControllerModels } from '../teleop/xr-models.js';
import { createMapping } from './mapping.js';
import { createPanels } from './panels.js';

document.title = msg.webxr.title;
document.body.insertAdjacentHTML(
  'afterbegin',
  `<canvas id="xr-scene" aria-label="${msg.webxr.canvas}"></canvas>
    <main id="xr-launcher" class="glass panel">
      <span class="xr-eyebrow">METALBREW PLAYGROUND · WEBXR</span>
      <h1>${msg.webxr.heading}</h1>
      <p>${msg.webxr.intro}</p>
      <label for="xr-scene-choice">${msg.webxr.select}</label>
      <select id="xr-scene-choice"></select>
      <label for="xr-eef-choice">${msg.ui.endEffector}</label>
      <select id="xr-eef-choice"><option value="gripper">${msg.ui.gripper}</option><option value="hand">${msg.ui.hand}</option></select>
      <button id="xr-enter" disabled>${msg.webxr.checking}</button>
      <p id="xr-status" role="status" aria-live="polite">${msg.webxr.preparing}</p>
      <progress id="xr-progress" max="100" value="0"></progress>
      <small>${msg.webxr.instructions}<br>${msg.webxr.handHint}</small>
      <a href="./">${msg.webxr.return}</a>
    </main>`,
);

const entries = catalogEntries.filter(
  (entry) => entry.teleop && layout(entry.config)[0]?.model === 'semi_lv1',
);
const launcher = document.querySelector('#xr-launcher'),
  enter = document.querySelector('#xr-enter'),
  choice = document.querySelector('#xr-scene-choice');
const endEffectorChoice = document.querySelector('#xr-eef-choice');
const status = document.querySelector('#xr-status'),
  progress = document.querySelector('#xr-progress');
for (const entry of entries) choice.add(new Option(`${entry.id.slice(0, 3)} · ${entry.title}`, entry.id));
const stage = createStage(document.querySelector('#xr-scene'), { immersive: true });
const { renderer, camera, scene } = stage;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local');
renderer.xr.setFoveation(1);
const rig = new Group();
scene.add(rig);
let runtime;
const files = new Map(),
  steps = new Map();
let generation = 0,
  current,
  currentTool,
  visual,
  metadata,
  snapshot,
  pendingLoad,
  ready = false;
let session,
  supported = false,
  supportChecked = false,
  entering = false,
  tracking = false,
  failure = '',
  message = msg.webxr.preparing,
  resetPhase = '';
let lastUI = 0,
  lastTime = 0,
  renderFrames = 0,
  rateStarted = 0,
  fps = 0,
  rate = 1,
  simulationTime = 0;
const inputs = new Map();
let previousCamera;
const eye = new Vector3(),
  headPosition = new Vector3(),
  orientation = new Quaternion(),
  worldOrientation = new Quaternion(),
  matrix = new Matrix4();
const downloads = new Downloads(reportDownload);
const mapping = createMapping((side, pose, trigger) => {
  if (pose) inputs.set(`target-${side}`, { type: 'target', side, pose });
  const { wrap, thumbPosition } = controllers[side];
  const values = metadata.grippers
    ? [trigger * metadata.hand_limits[side][0][1]]
    : handSkill(side, { pinch: trigger, wrap, thumb: thumbPosition }, metadata.hand_limits[side]);
  inputs.set(`hands-${side}`, { type: 'hands', side, values });
});
const panels = createPanels(action);
scene.add(panels.group);
panels.group.visible = false;
const controllers = [0, 1].map(() => {
  const root = new Group(),
    model = new Group();
  root.add(model);
  scene.add(root);
  root.visible = false;
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 0, 0, -1], 3));
  const ray = new Line(
    geometry,
    new LineBasicMaterial({ color: '#54dfbd', transparent: true, opacity: 0.75, depthTest: false }),
  );
  ray.renderOrder = 110;
  scene.add(ray);
  ray.visible = false;
  return {
    root,
    model,
    ray,
    source: null,
    pose: null,
    gamepad: null,
    thumb: false,
    face: false,
    wrapPressed: false,
    wrap: 0,
    thumbPosition: [0, 0],
    trigger: false,
    clickTime: -Infinity,
    pressed: null,
  };
});

function post(type, data = {}) {
  runtime?.send('control', { message: { type, ...data } });
}
function refresh() {
  lastUI = -Infinity;
}
function resetHands() {
  controllers.forEach((controller) => {
    controller.wrap = 0;
    controller.thumbPosition.fill(0);
  });
}
function hold(detail = msg.webxr.released) {
  mapping.stop();
  inputs.clear();
  controllers.forEach((controller) => {
    controller.pressed = null;
    controller.clickTime = -Infinity;
  });
  message = detail;
  refresh();
}
function reportDownload(file) {
  files.set(file.key, file);
  refresh();
}
function modeShortcut(controller) {
  return (
    controller.source?.profiles.some((profile) => /^(pico|oculus-touch|meta-quest)/.test(profile)) &&
    controller.gamepad?.buttons.length > 4
  );
}
function updateProgress() {
  const total = [...files.values()].reduce((sum, file) => sum + file.size, 0);
  const loaded = [...files.values()].reduce((sum, file) => sum + file.loaded, 0);
  return ready
    ? 100
    : Math.min(
        99,
        Math.round(
          80 * (total ? loaded / total : 0) +
            (20 * [...steps.values()].filter((value) => value === 'done').length) / Math.max(1, steps.size),
        ),
      );
}
async function select(name) {
  const entry = entries.find((entry) => entry.id === name);
  const tool = endEffectorChoice.value;
  if (!entry || (current === name && currentTool === tool && (ready || pendingLoad))) return;
  hold(msg.webxr.switching);
  ready = false;
  tracking = false;
  failure = '';
  snapshot = null;
  resetPhase = '';
  resetHands();
  pendingLoad?.reject(new DOMException(msg.webxr.change, 'AbortError'));
  pendingLoad = null;
  generation++;
  const id = generation;
  current = name;
  currentTool = tool;
  runtime?.dispose();
  runtime = null;
  choice.value = name;
  downloads.cancel();
  files.clear();
  steps.clear();
  for (const step of ['model', 'simulation', 'ik']) steps.set(step, 'pending');
  stage.setModel(null);
  visual?.dispose();
  visual = null;
  message = msg.webxr.downloading;
  refresh();
  const url = new URL(location.href);
  url.searchParams.set('scene', name);
  url.searchParams.set('eef', endEffectorChoice.value);
  history.replaceState(null, '', url);
  let page, model, environment;
  try {
    const report = (file) => {
      if (id === generation) reportDownload(file);
    };
    const source = await projectFor(entry, report);
    if (id !== generation) return;
    const robots = layout(entry.config);
    robots[0].effector = tool;
    const project = { ...source, files: new Map(source.files) };
    project.files.set('playground.json', JSON.stringify({ ...entry.config, robots }));
    page = await loadProject(entry, report, { current: project });
    if (id !== generation) return;
    runtime = createNotebookRuntime({ ...projectEnvironment(entry.config), physics: page.physics });
    let world;
    const firstFrame = new Promise((resolve, reject) => {
      pendingLoad = { id, reject };
      runtime.connect(id, {
        error(error) {
          if (id === generation) fail(error);
        },
        message(data) {
          if (id !== generation) return;
          if (data.type === 'download') report(data);
          if (data.type === 'progress') steps.set(data.step, data.status);
          if (data.type === 'loaded') world = data;
          if (data.type === 'snapshot' && world) {
            snapshot = data;
            resolve(data);
          }
          if (data.type === 'scene-reset') {
            resetHands();
            resetPhase = '';
            calibrationRequested = true;
            if (session?.visibilityState === 'visible') resume();
          }
          if (data.type === 'error' || data.type === 'scene-reset-failed') fail(Error(data.message));
        },
      });
    });
    const load = async () => {
      const inputs = await visualInputs(page, downloads);
      // Immersive sessions own the XR framebuffer. Only packaged visuals may run here.
      if (inputs.extension.files) {
        const { scriptSources, loadSceneModule } = await import('../workspace/modules.js');
        const { sceneAsset } = await import('../scenes/resources.js');
        inputs.extension = await loadSceneModule(scriptSources(name), 'visual', (file) =>
          sceneAsset(name, file),
        );
      }
      if (id !== generation || failure) return;
      const next = await stage.loadModel(
        entry.preview,
        downloads,
        (value) => {
          if (id === generation) steps.set('model', value);
        },
        inputs,
        name,
      );
      try {
        await next.prepareRobots(robots);
        if (id !== generation || failure) next.dispose();
        else model = next;
      } catch (error) {
        next.dispose();
        throw error;
      }
    };
    const [first] = await Promise.all([firstFrame, load()]);
    if (id !== generation || !model) return;
    const { meta, render } = world;
    model.applyLayout(meta);
    environment = renderEnvironment(model, render);
    const bodies = environment.bodies;
    const robot = meta.robots[0];
    metadata = { ...robot, grippers: robot.end_effector === 'gripper' };
    const view = model,
      layer = environment,
      release = page.disposeModules;
    visual = {
      scene: view.scene,
      update(frame) {
        view.update(frame, false, meta.visualBodies);
        layer.update(frame.poses);
        view.scene.updateMatrixWorld(true);
      },
      setBodyVisibility(names, visible) {
        for (const body of bodies)
          if (names.some((name) => body.userData.name === robot.id + '/' + name)) body.visible = visible;
      },
      dispose() {
        layer.dispose();
        view.dispose();
        release();
      },
    };
    const camera = page.camera.camera;
    model = environment = page = null;
    visual.update(first);
    mapping.configure(metadata, bodies);
    eye.copy(mapping.eye());
    visual.setBodyVisibility(['head_yaw_link', 'head_pitch_link'], !session);
    stage.setModel(visual.scene, { frameCamera: false });
    if (!session) stage.setCamera(camera);
    ready = true;
    steps.set('model', 'done');
    steps.set('simulation', 'done');
    steps.set('ik', 'done');
    message = msg.webxr.ready;
    if (session?.visibilityState === 'visible') resume();
    refresh();
  } catch (error) {
    if (id === generation && error.name !== 'AbortError') fail(error);
  } finally {
    environment?.dispose();
    model?.dispose();
    page?.disposeModules();
    if (pendingLoad?.id === id) pendingLoad = null;
  }
}
function fail(error) {
  pendingLoad?.reject(error);
  hold(msg.webxr.stopped);
  ready = false;
  failure = error.message || String(error);
  downloads.cancel();
  runtime?.dispose();
  runtime = null;
  snapshot = null;
  refresh();
}
function action(id) {
  if (id.startsWith('scene:')) {
    void select(id.slice(6));
    return;
  }
  if (id === 'exit') {
    void session?.end().catch((error) => fail(error));
    return;
  }
  if (id === 'retry') {
    currentTool = null;
    void select(choice.value);
    return;
  }
  if (!ready) return;
  if (id === 'eef') {
    endEffectorChoice.value = endEffectorChoice.value === 'hand' ? 'gripper' : 'hand';
    void select(current);
    return;
  }
  if (id === 'start') {
    if (!tracking || !mapping.calibrated || resetPhase || session?.visibilityState !== 'visible') return;
    inputs.clear();
    post('teleop', { enabled: true });
    mapping.start();
    message = msg.webxr.active;
    refresh();
    return;
  }
  if (id === 'mapping') {
    inputs.clear();
    mapping.setMode(mapping.mode === 'absolute' ? 'relative' : 'absolute');
    refresh();
    return;
  }
  if (id === 'scale-down' || id === 'scale-up') {
    mapping.setScale(mapping.scale + (id === 'scale-up' ? 0.1 : -0.1));
    refresh();
    return;
  }
  if (id === 'reference') {
    hold(msg.webxr.aligned);
    calibrationRequested = true;
    return;
  }
  if (id === 'reset' && !resetPhase) {
    hold(msg.webxr.resetting);
    resetPhase = 'resetting';
    runtime.send('reset-scene');
  }
}
let calibrationRequested = false;
function renderUI(time) {
  if (time - lastUI < 150) return;
  lastUI = time;
  const percent = updateProgress(),
    entry = entries.find((entry) => entry.id === current);
  status.textContent = failure || `${message}${ready ? '' : ` · ${percent}%`}`;
  progress.value = percent;
  progress.hidden = ready;
  enter.disabled = !supported || !ready || entering;
  enter.textContent = session
    ? msg.webxr.entered
    : !supportChecked
      ? msg.webxr.checking
      : supported
        ? msg.webxr.enter
        : msg.webxr.unsupported;
  const metrics = msg.webxr.stats(fps || '—', rate.toFixed(2), Math.floor(simulationTime));
  const left = [
    msg.webxr.select,
    entries.map((item) => ({
      buttons: [
        {
          id: `scene:${item.id}`,
          text: `${item.id.slice(0, 3)}  ${item.title}`,
          selected: item.id === current,
          disabled: !ready && !failure,
        },
      ],
    })),
    msg.webxr.description(metrics, endEffectorChoice.value === 'hand' ? msg.ui.hand : msg.ui.gripper),
  ];
  let right;
  if (!ready) {
    const labels = {
      model: msg.loading.model,
      simulation: msg.loading.simulation,
      ik: msg.ui.ik,
      particles: msg.webxr.jolt,
    };
    right = [
      failure ? msg.webxr.unavailable : msg.webxr.progress(percent),
      [
        {
          text: failure
            ? failure.slice(0, 180)
            : [...steps]
                .filter(([id]) => labels[id])
                .map(([id, value]) =>
                  value === 'done' ? `${labels[id]} · ${msg.common.done}` : labels[id] + '…',
                )
                .join('\n'),
        },
        ...(failure ? [{ buttons: [{ id: 'retry', text: msg.webxr.reload, primary: true }] }] : []),
        { buttons: [{ id: 'exit', text: msg.webxr.exit }] },
      ],
    ];
  } else {
    right = [
      entry.title,
      [
        {
          buttons: [
            {
              id: 'start',
              text: resetPhase ? msg.webxr.resetting : tracking ? msg.webxr.start : msg.webxr.waiting,
              primary: true,
              disabled: !tracking || !!resetPhase,
            },
          ],
        },
        {
          label: msg.ui.mapping,
          buttons: [
            { id: 'mapping', text: mapping.mode === 'absolute' ? msg.webxr.absolute : msg.webxr.relative },
          ],
        },
        {
          label: msg.webxr.scale(
            mapping.scale.toFixed(1),
            mapping.mode === 'relative' ? msg.webxr.fixed : '',
          ),
          buttons: [
            {
              id: 'scale-down',
              text: '− 0.1×',
              disabled: mapping.mode === 'relative' || mapping.scale <= 0.5,
            },
            { id: 'scale-up', text: '+ 0.1×', disabled: mapping.mode === 'relative' || mapping.scale >= 1.5 },
          ],
        },
        {
          label: msg.ui.endEffector,
          buttons: [
            { id: 'eef', text: endEffectorChoice.value === 'hand' ? msg.webxr.hand : msg.webxr.gripper },
          ],
        },
        {
          buttons: [
            { id: 'reference', text: msg.webxr.realign, disabled: !!resetPhase },
            { id: 'reset', text: msg.webxr.reset, disabled: !!resetPhase },
          ],
        },
        { buttons: [{ id: 'exit', text: msg.webxr.exit }] },
      ],
      message,
    ];
  }
  const handControls = endEffectorChoice.value === 'hand' ? msg.webxr.controls : msg.webxr.trigger;
  panels.set(left, right, [
    msg.webxr.mapping(
      mapping.mode === 'absolute' ? msg.ui.absolute : msg.ui.relative,
      mapping.scale.toFixed(1),
    ),
    [
      {
        text: msg.webxr.panel(
          mapping.mode === 'relative' ? msg.webxr.hold : '',
          handControls,
          controllers.some(modeShortcut) ? msg.webxr.switchMapping : '',
          fps || '—',
          rate.toFixed(2),
        ),
      },
    ],
  ]);
}

function collectSources(frame, reference) {
  for (const controller of controllers) {
    controller.pose = null;
    controller.gamepad = null;
  }
  for (const source of session.inputSources) {
    const side = source.handedness === 'left' ? 0 : source.handedness === 'right' ? 1 : -1;
    if (side < 0 || source.hand || source.targetRayMode !== 'tracked-pointer' || !source.gripSpace) continue;
    const controller = controllers[side];
    if (controller.source !== source) {
      Object.assign(controller, {
        source,
        thumb: false,
        face: false,
        wrapPressed: true,
        trigger: false,
        clickTime: -Infinity,
        pressed: null,
      });
    }
    controller.pose = frame.getPose(source.gripSpace, reference);
    controller.gamepad = source.gamepad;
  }
  tracking = controllers.every(
    ({ pose, gamepad }) =>
      pose &&
      !pose.emulatedPosition &&
      gamepad?.mapping === 'xr-standard' &&
      gamepad.buttons.length >= 4 &&
      gamepad.axes.length >= 4,
  );
}
function buttons(time, delta) {
  for (const controller of controllers) {
    const gamepad = controller.gamepad;
    if (!gamepad) continue;
    const thumb = !!gamepad.buttons[3]?.pressed;
    if (thumb && !controller.thumb) {
      if (time - controller.clickTime <= 350) hold();
      else controller.clickTime = time;
    }
    controller.thumb = thumb;
    const face = modeShortcut(controller) && !!gamepad.buttons[4]?.pressed;
    if (face && !controller.face && mapping.enabled) action('mapping');
    controller.face = face;
    const wrap = !!gamepad.buttons[5]?.pressed;
    if (mapping.enabled && metadata && !metadata.grippers) {
      if (wrap && !controller.wrapPressed) controller.wrap = 1 - controller.wrap;
      [gamepad.axes[2], -gamepad.axes[3]].forEach((value, axis) => {
        if (Math.abs(value) < 0.15) return;
        controller.thumbPosition[axis] = Math.max(
          -1,
          Math.min(1, controller.thumbPosition[axis] + value * delta * 2),
        );
      });
    }
    controller.wrapPressed = wrap;
  }
}
function interact(frame, reference) {
  for (let side = 0; side < controllers.length; side++) {
    const controller = controllers[side],
      enabled = !mapping.enabled && session.visibilityState === 'visible';
    const rayPose = controller.pose && frame.getPose(controller.source.targetRaySpace, reference);
    controller.root.visible = enabled && !!controller.pose;
    controller.ray.visible = enabled && !!rayPose;
    if (controller.root.visible) {
      matrix.fromArray(controller.pose.transform.matrix).premultiply(rig.matrixWorld);
      matrix.decompose(controller.root.position, controller.root.quaternion, controller.root.scale);
    }
    let hit;
    if (controller.ray.visible) {
      matrix.fromArray(rayPose.transform.matrix).premultiply(rig.matrixWorld);
      matrix.decompose(controller.ray.position, controller.ray.quaternion, controller.ray.scale);
      hit = panels.point(side, matrix, true);
      controller.ray.scale.z = hit.distance;
    } else panels.point(side, matrix, false);
    const trigger = !!controller.gamepad?.buttons[0]?.pressed;
    if (enabled && trigger && !controller.trigger) controller.pressed = hit?.id;
    if (enabled && !trigger && controller.trigger) {
      if (controller.pressed === hit?.id) panels.click(hit?.id);
      controller.pressed = null;
    }
    controller.trigger = trigger;
  }
}
function sendInputs() {
  if (ready && mapping.enabled && inputs.size)
    post('inputs', { robot: metadata.id, inputs: [...inputs.values()] });
  inputs.clear();
}
function applySnapshot() {
  if (!ready || !snapshot) return;
  const frame = snapshot;
  snapshot = null;
  visual.update(frame);
  eye.copy(mapping.eye());
  stage.update();
  rate = frame.status.rate;
  simulationTime = frame.status.time;
}
function render(time, frame) {
  const delta = lastTime ? Math.min(0.1, (time - lastTime) / 1000) : 0.016;
  lastTime = time;
  renderFrames++;
  if (time - rateStarted >= 1000) {
    fps = Math.round((renderFrames * 1000) / (time - rateStarted));
    renderFrames = 0;
    rateStarted = time;
  }
  applySnapshot();
  if (session && frame) {
    const reference = renderer.xr.getReferenceSpace(),
      viewer = frame.getViewerPose(reference);
    if (!viewer || viewer.emulatedPosition) {
      if (mapping.enabled) hold(msg.webxr.lost);
      return;
    }
    collectSources(frame, reference);
    if (ready && (!mapping.calibrated || calibrationRequested)) {
      mapping.calibrate(viewer.transform);
      calibrationRequested = false;
      panels.reset();
    }
    if (mapping.enabled && (!tracking || session.visibilityState !== 'visible')) hold(msg.webxr.interrupted);
    buttons(time, delta);
    if (ready && tracking) mapping.update(viewer.transform, controllers);
    rig.quaternion.copy(mapping.rotation);
    headPosition
      .set(viewer.transform.position.x, viewer.transform.position.y, viewer.transform.position.z)
      .applyQuaternion(rig.quaternion);
    rig.position.copy(eye).sub(headPosition);
    rig.updateMatrixWorld(true);
    orientation.set(
      viewer.transform.orientation.x,
      viewer.transform.orientation.y,
      viewer.transform.orientation.z,
      viewer.transform.orientation.w,
    );
    worldOrientation.copy(rig.quaternion).multiply(orientation);
    panels.update(eye, worldOrientation, delta, mapping.enabled);
    renderUI(time);
    interact(frame, reference);
    sendInputs();
  } else renderUI(time);
  renderer.render(scene, camera);
}
renderer.setAnimationLoop(render);

function resume() {
  if (ready) runtime.send('activate');
}
async function enterXR() {
  if (!supported || !ready || entering) return;
  entering = true;
  refresh();
  let next;
  try {
    failure = '';
    next = await navigator.xr.requestSession('immersive-vr', { requiredFeatures: ['local'] });
    calibrationRequested = true;
    renderFrames = 0;
    rateStarted = performance.now();
    session = next;
    previousCamera = { position: camera.position.clone(), quaternion: camera.quaternion.clone() };
    rig.add(camera);
    camera.position.set(0, 0, 0);
    camera.quaternion.identity();
    camera.clearViewOffset();
    camera.updateProjectionMatrix();
    panels.reset();
    panels.group.visible = true;
    visual.setBodyVisibility(['head_yaw_link', 'head_pitch_link'], false);
    next.addEventListener('visibilitychange', () => {
      if (next !== session) return;
      if (next.visibilityState !== 'visible') hold(msg.webxr.paused);
      if (next.visibilityState === 'hidden') runtime?.send('suspend');
      else resume();
    });
    await renderer.xr.setSession(next);
    renderer.xr.getReferenceSpace().addEventListener('reset', () => {
      hold(msg.webxr.resetSpace);
      calibrationRequested = true;
    });
    calibrationRequested = true;
    document.body.classList.add('xr-presenting');
    resume();
    refresh();
  } catch (error) {
    if (next && renderer.xr.getSession() === next) await next.end().catch(() => {});
    restoreDesktop();
    failure = msg.webxr.enterFailed(error.message);
    refresh();
  } finally {
    entering = false;
    refresh();
  }
}
function restoreDesktop() {
  post('teleop', { enabled: false });
  hold(msg.webxr.exited);
  session = null;
  tracking = false;
  runtime?.send('suspend');
  inputs.clear();
  panels.group.visible = false;
  controllers.forEach(({ root, ray }) => {
    root.visible = ray.visible = false;
  });
  scene.add(camera);
  if (previousCamera) {
    camera.position.copy(previousCamera.position);
    camera.quaternion.copy(previousCamera.quaternion);
    previousCamera = null;
  }
  visual?.setBodyVisibility(['head_yaw_link', 'head_pitch_link'], true);
  document.body.classList.remove('xr-presenting');
}
renderer.xr.addEventListener('sessionend', restoreDesktop);
enter.addEventListener('click', () => {
  void enterXR();
});
choice.addEventListener('change', () => {
  void select(choice.value);
});
endEffectorChoice.addEventListener('change', () => {
  void select(choice.value);
});
window.addEventListener(
  'pagehide',
  () => {
    mapping.stop();
    runtime?.dispose();
    visual?.dispose();
    downloads.cancel();
    renderer.setAnimationLoop(null);
    panels.dispose();
    stage.dispose();
  },
  { once: true },
);
renderer.domElement.addEventListener('webglcontextlost', (event) => {
  event.preventDefault();
  fail(new Error(msg.webxr.contextLost));
  void session?.end().catch(() => {});
});
async function detectSupport() {
  try {
    supported = !!navigator.xr && isSecureContext && (await navigator.xr.isSessionSupported('immersive-vr'));
  } catch (error) {
    failure = msg.webxr.checkFailed(error.message);
  }
  supportChecked = true;
  refresh();
}
void detectSupport();
const initialScene = new URL(location.href).searchParams.get('scene');
const initial = entries.find((entry) => entry.id === initialScene) ?? entries[0];
const requestedTool = new URL(location.href).searchParams.get('eef');
endEffectorChoice.value = ['hand', 'gripper'].includes(requestedTool)
  ? requestedTool
  : layout(initial.config)[0].effector;
void select(initial.id);
const controllerDownloads = new Downloads(() => {});
void loadControllerModels(controllerDownloads, [controllerResource])
  .then(([asset]) => {
    const bounds = new Box3().setFromObject(asset.scene),
      center = bounds.getCenter(new Vector3()),
      size = 0.16 / bounds.getSize(new Vector3()).length();
    controllers.forEach((controller, side) => {
      const model = side ? asset.scene : asset.scene.clone(true);
      model.scale.set(side ? size : -size, size, size);
      model.position.copy(center).multiply(model.scale).negate();
      controller.model.add(model);
    });
  })
  .catch((error) => {
    message = error.message;
    refresh();
  });
