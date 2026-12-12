import { handSkill } from '../hand-skills.js';
import './style.css';
import { Box3, BufferGeometry, Float32BufferAttribute, Group, Line, LineBasicMaterial, Matrix4, Mesh, MeshStandardMaterial, BoxGeometry, Quaternion, Vector3 } from 'three';
import { createStage, loadModel } from '../scene.js';
import { scenarios, sceneAlias } from '../scenes/index.js';
import { Downloads, manifest, modelResources, sceneResources, scenes } from '../runtime.js';
import { controllerResource, loadControllerModels } from '../xr-models.js';
import { createMapping } from './mapping.js';
import { createPanels } from './panels.js';

const entries = scenarios.filter((entry) => !entry.notebook && entry.teleop !== false);
const launcher = document.querySelector('#xr-launcher'), enter = document.querySelector('#xr-enter'), choice = document.querySelector('#xr-scene-choice');
const endEffectorChoice = document.querySelector('#xr-eef-choice');
endEffectorChoice.value = new URL(location.href).searchParams.get('eef') === 'hand' ? 'hand' : 'gripper';
const status = document.querySelector('#xr-status'), progress = document.querySelector('#xr-progress');
for (const entry of entries) choice.add(new Option(`${entry.id.slice(0, 3)} · ${entry.title}`, entry.id));
const stage = createStage(document.querySelector('#xr-scene'), { immersive: true });
const { renderer, camera, scene } = stage;
renderer.xr.enabled = true; renderer.xr.setReferenceSpaceType('local'); renderer.xr.setFoveation(1);
const rig = new Group(); scene.add(rig);
const worker = new Worker(new URL('../physics-worker.js', import.meta.url), { type: 'module' });
const files = new Map(), steps = new Map();
let generation = 0, current, currentAsset, visual, metadata, snapshot, pendingLoad, framePending = false, ready = false;
let session, supported = false, supportChecked = false, entering = false, tracking = false, failure = '', message = '正在准备场景', resetPhase = '';
let backend = 'Locus', lastUI = 0, lastTime = 0, renderFrames = 0, rateStarted = 0, fps = 0, rate = 1, simulationTime = 0;
const inputs = new Map();
let previousCamera;
const eye = new Vector3(), headPosition = new Vector3(), orientation = new Quaternion(), worldOrientation = new Quaternion(), matrix = new Matrix4();
const downloads = new Downloads(reportDownload);
const mapping = createMapping((side, pose, trigger) => {
  if (pose) inputs.set(`target-${side}`, { type: 'target', side, pose });
  const { wrap, thumbPosition } = controllers[side];
  const values = metadata.grippers ? [trigger * .9] : handSkill(side, { pinch: trigger, wrap, thumb: thumbPosition }, metadata.hand_limits[side]);
  inputs.set(`hands-${side}`, { type: 'hands', side, values });
});
const panels = createPanels(action); scene.add(panels.group); panels.group.visible = false;
const controllers = [0, 1].map(() => {
  const root = new Group(), model = new Group(); root.add(model); scene.add(root); root.visible = false;
  const fallback = new Mesh(new BoxGeometry(.035, .06, .09), new MeshStandardMaterial({ color: '#dddeda', roughness: .8 }));
  model.add(fallback);
  const geometry = new BufferGeometry(); geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 0, 0, -1], 3));
  const ray = new Line(geometry, new LineBasicMaterial({ color: '#54dfbd', transparent: true, opacity: .75, depthTest: false }));
  ray.renderOrder = 110; scene.add(ray); ray.visible = false;
  return { root, model, fallback, ray, source: null, pose: null, gamepad: null, thumb: false, face: false, wrapPressed: false, wrap: 0, thumbPosition: [0, 0], trigger: false, clickTime: -Infinity, pressed: null };
});

function post(type, data = {}) { worker.postMessage({ type, id: generation, ...data }); }
function refresh() { lastUI = -Infinity; }
function resetHands() {
  controllers.forEach(controller => { controller.wrap = 0; controller.thumbPosition.fill(0); });
}
function hold(detail = '已释放手柄，可以操作两侧面板') {
  mapping.stop(); inputs.clear();
  controllers.forEach((controller) => { controller.pressed = null; controller.clickTime = -Infinity; });
  message = detail; refresh();
}
function reportDownload(file) { files.set(file.key, file); refresh(); }
function modeShortcut(controller) { return controller.source?.profiles.some((profile) => /^(pico|oculus-touch|meta-quest)/.test(profile)) && controller.gamepad?.buttons.length > 4; }
function updateProgress() {
  const total = [...files.values()].reduce((sum, file) => sum + file.size, 0);
  const loaded = [...files.values()].reduce((sum, file) => sum + file.loaded, 0);
  return ready ? 100 : Math.min(99, Math.round(80 * (total ? loaded / total : 0) + 20 * [...steps.values()].filter((value) => value === 'done').length / Math.max(1, steps.size)));
}
async function select(name) {
  const entry = entries.find((entry) => entry.id === name);
  const asset = entry?.endEffectors[endEffectorChoice.value];
  if (!asset || currentAsset === asset && (ready || pendingLoad)) return;
  hold('正在切换例程'); ready = false; tracking = false; failure = ''; framePending = false; snapshot = null; resetPhase = '';
  resetHands();
  pendingLoad?.reject(new DOMException('场景切换', 'AbortError')); pendingLoad = null;
  generation++; const id = generation; current = name; currentAsset = asset; choice.value = name;
  downloads.cancel(); files.clear(); steps.clear();
  for (const step of ['model', 'simulation', 'ik']) steps.set(step, 'pending');
  for (const key of new Set([...modelResources(asset), ...sceneResources(asset)])) files.set(key, { key, size: manifest[key].size, loaded: 0, done: false });
  stage.setModel(null); visual?.dispose(); visual = null;
  message = '正在下载和初始化'; refresh();
  const url = new URL(location.href); url.searchParams.set('scene', name); url.searchParams.set('eef', endEffectorChoice.value); history.replaceState(null, '', url);
  let next, cancelled = false;
  try {
    const physics = new Promise((resolve, reject) => { pendingLoad = { id, resolve, reject }; });
    post('load', { name: asset });
    const model = loadModel(asset, downloads, (value) => { if (id === generation) { steps.set('model', value); refresh(); } }).then((value) => {
      if (cancelled || id !== generation) { value.dispose(); throw new DOMException('场景切换', 'AbortError'); }
      next = value; return value;
    });
    const [, first] = await Promise.all([model, physics]);
    if (id !== generation) { next?.dispose(); return; }
    next.update(first); visual = next; next = null; metadata = first.metadata;
    mapping.configure(metadata, visual); eye.copy(mapping.eye());
    visual.setBodyVisibility(['head_yaw_link', 'head_pitch_link'], !session);
    stage.setModel(visual.scene, { frameCamera: false });
    if (!session) stage.setCamera(scenes[asset].camera);
    snapshot = first; ready = true; steps.set('model', 'done'); steps.set('simulation', 'done'); steps.set('ik', 'done');
    message = '场景已就绪，进入后用扳机操作悬浮面板';
    if (session?.visibilityState === 'visible') post('activate');
    refresh();
  } catch (error) {
    cancelled = true;
    next?.dispose();
    if (id === generation && error.name !== 'AbortError') fail(error);
  } finally { if (pendingLoad?.id === id) pendingLoad = null; }
}
function fail(error) {
  hold('仿真已停止'); ready = false; failure = error.message || String(error);
  downloads.cancel(); post('stop'); framePending = false; snapshot = null;
  refresh();
}
worker.onmessage = ({ data }) => {
  if (data.id !== generation) return;
  if (data.type === 'download') reportDownload(data);
  else if (data.type === 'progress') { steps.set(data.step, data.status); refresh(); }
  else if (data.type === 'loaded') pendingLoad?.resolve(data);
  else if (data.type === 'snapshot' || data.type === 'suspended') {
    snapshot = data; framePending = false;
    if (data.type === 'suspended' && resetPhase === 'suspending') { resetPhase = 'resetting'; post('reset'); }
    else if (data.type === 'snapshot' && resetPhase === 'resetting') { resetHands(); resetPhase = ''; calibrationRequested = true; if (session?.visibilityState === 'visible') resume(); }
  }
  else if (data.type === 'error') { if (pendingLoad) pendingLoad.reject(new Error(data.message)); else fail(new Error(data.message)); }
};
worker.onerror = (event) => { if (pendingLoad) pendingLoad.reject(new Error(event.message)); else fail(new Error(event.message)); };

function action(id) {
  if (id.startsWith('scene:')) { void select(id.slice(6)); return; }
  if (id === 'exit') { void session?.end().catch((error) => fail(error)); return; }
  if (id === 'retry') { currentAsset = null; void select(choice.value); return; }
  if (!ready) return;
  if (id === 'eef') { endEffectorChoice.value = endEffectorChoice.value === 'hand' ? 'gripper' : 'hand'; void select(current); return; }
  if (id === 'start') {
    if (!tracking || !mapping.calibrated || resetPhase || session?.visibilityState !== 'visible') return;
    inputs.clear(); mapping.start(performance.now()); message = '遥操中'; refresh(); return;
  }
  if (id === 'mapping') { inputs.clear(); mapping.setMode(mapping.mode === 'absolute' ? 'relative' : 'absolute', performance.now()); refresh(); return; }
  if (id === 'solver') { backend = ({ Locus: 'SuperSonicLite', SuperSonicLite: 'DAQP', DAQP: 'Locus' })[backend]; post('backend', { value: backend }); refresh(); return; }
  if (id === 'scale-down' || id === 'scale-up') { mapping.setScale(mapping.scale + (id === 'scale-up' ? .1 : -.1), performance.now()); refresh(); return; }
  if (id === 'reference') { hold('已重新对齐，确认姿势后开始遥操'); calibrationRequested = true; return; }
  if (id === 'reset' && !resetPhase) { hold('正在重置场景'); resetPhase = 'suspending'; post('suspend'); }
}
let calibrationRequested = false;
function renderUI(time) {
  if (time - lastUI < 150) return;
  lastUI = time;
  const percent = updateProgress(), entry = entries.find((entry) => entry.id === current);
  status.textContent = failure || `${message}${ready ? '' : ` · ${percent}%`}`;
  progress.value = percent; progress.hidden = ready;
  enter.disabled = !supported || !ready || entering;
  enter.textContent = session ? '已进入 WebXR' : !supportChecked ? '正在检查 WebXR 支持…' : supported ? '进入 WebXR' : '此浏览器暂不支持沉浸式 WebXR';
  const metrics = `渲染 ${fps || '—'} FPS · 仿真 ${rate.toFixed(2)}× · ${Math.floor(simulationTime)} s`;
  const left = ['选择例程', entries.map((item) => ({ buttons: [{ id: `scene:${item.id}`, text: `${item.id.slice(0, 3)}  ${item.title}`, selected: item.id === current, disabled: !ready && !failure }] })), `${metrics}\n双手柄 · ${endEffectorChoice.value === 'hand' ? '灵巧手' : '夹爪'} · 第一人称`];
  let right;
  if (!ready) {
    const labels = { model: '3D模型', simulation: 'Mujoco 仿真环境', ik: '逆运动学求解器', grains: 'Jolt 粒子环境' };
    right = [failure ? '场景暂不可用' : `正在准备 ${percent}%`, [
      { text: failure ? failure.slice(0, 180) : [...steps].filter(([id]) => labels[id]).map(([id, value]) => `${value === 'done' ? '✓' : '◌'}  ${labels[id]}`).join('\n') },
      ...(failure ? [{ buttons: [{ id: 'retry', text: '重新加载', primary: true }] }] : []),
      { buttons: [{ id: 'exit', text: '退出 WebXR' }] },
    ]];
  } else {
    right = [entry.title, [
      { buttons: [{ id: 'start', text: resetPhase ? '正在重置场景' : tracking ? '开始遥操' : '等待有效双手柄追踪', primary: true, disabled: !tracking || !!resetPhase }] },
      { label: '遥操映射', buttons: [{ id: 'mapping', text: mapping.mode === 'absolute' ? '绝对 · 点击切换相对' : '相对 · 点击切换绝对' }] },
      { label: `位移比例 ${mapping.scale.toFixed(1)}×${mapping.mode === 'relative' ? '（相对模式固定）' : ''}`, buttons: [{ id: 'scale-down', text: '− 0.1×', disabled: mapping.mode === 'relative' || mapping.scale <= .5 }, { id: 'scale-up', text: '+ 0.1×', disabled: mapping.mode === 'relative' || mapping.scale >= 1.5 }] },
      { label: '末端执行器', buttons: [{ id: 'eef', text: endEffectorChoice.value === 'hand' ? '灵巧手 · 切换夹爪' : '夹爪 · 切换灵巧手' }] },
      { label: '逆运动学求解器', buttons: [{ id: 'solver', text: backend }] },
      { buttons: [{ id: 'reference', text: '重新对齐', disabled: !!resetPhase }, { id: 'reset', text: '重置场景', disabled: !!resetPhase }] },
      { buttons: [{ id: 'exit', text: '退出 WebXR' }] },
    ], message];
  }
  const handControls = endEffectorChoice.value === 'hand' ? '扳机捏合，Y / B 切换包握，摇杆调整拇指' : '扳机开合夹爪';
  panels.set(left, right, [`${mapping.mode === 'absolute' ? '绝对' : '相对'}遥操 ${mapping.scale.toFixed(1)}×`, [{ text: `${mapping.mode === 'relative' ? '侧扳机按住移动；' : ''}${handControls}\n${controllers.some(modeShortcut) ? 'A / X 切换映射，' : ''}双击摇杆返回面板\n渲染 ${fps || '—'} FPS · 仿真 ${rate.toFixed(2)}×` }]]);
}

function collectSources(frame, reference) {
  for (const controller of controllers) { controller.pose = null; controller.gamepad = null; }
  for (const source of session.inputSources) {
    const side = source.handedness === 'left' ? 0 : source.handedness === 'right' ? 1 : -1;
    if (side < 0 || source.hand || source.targetRayMode !== 'tracked-pointer' || !source.gripSpace) continue;
    const controller = controllers[side];
    if (controller.source !== source) {
      Object.assign(controller, { source, thumb: false, face: false, wrapPressed: true, trigger: false, clickTime: -Infinity, pressed: null });
    }
    controller.pose = frame.getPose(source.gripSpace, reference);
    controller.gamepad = source.gamepad;
  }
  tracking = controllers.every(({ pose, gamepad }) => pose && !pose.emulatedPosition && gamepad?.mapping === 'xr-standard' && gamepad.buttons.length >= 4 && gamepad.axes.length >= 4);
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
        if (Math.abs(value) < .15) return;
        controller.thumbPosition[axis] = Math.max(-1, Math.min(1, controller.thumbPosition[axis] + value * delta * 2));
      });
    }
    controller.wrapPressed = wrap;
  }
}
function interact(frame, reference) {
  for (let side = 0; side < controllers.length; side++) {
    const controller = controllers[side], enabled = !mapping.enabled && session.visibilityState === 'visible';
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
      hit = panels.point(side, matrix, true); controller.ray.scale.z = hit.distance;
    } else panels.point(side, matrix, false);
    const trigger = !!controller.gamepad?.buttons[0]?.pressed;
    if (enabled && trigger && !controller.trigger) controller.pressed = hit?.id;
    if (enabled && !trigger && controller.trigger) { if (controller.pressed === hit?.id) panels.click(hit?.id); controller.pressed = null; }
    controller.trigger = trigger;
  }
}
function sendInputs() {
  if (ready && mapping.enabled && inputs.size) post('inputs', { inputs: [...inputs.values()] });
  inputs.clear();
}
function applySnapshot() {
  if (!ready || !snapshot) return;
  const frame = snapshot; snapshot = null;
  visual.update(frame); eye.copy(mapping.eye()); stage.update();
  rate = frame.status.rate; simulationTime = frame.status.time;
  if (session && !framePending && session.visibilityState === 'visible') {
    framePending = true;
    worker.postMessage({ type: 'tick', id: generation, poses: frame.poses, skins: frame.skins, field: frame.field, sceneRevision: frame.status.shipping?.revision }, [frame.poses.buffer, ...frame.skins.map((skin) => skin.buffer), ...(frame.field ? [frame.field.values.buffer] : [])]);
  }
}
function render(time, frame) {
  const delta = lastTime ? Math.min(.1, (time - lastTime) / 1000) : .016; lastTime = time;
  renderFrames++;
  if (time - rateStarted >= 1000) { fps = Math.round(renderFrames * 1000 / (time - rateStarted)); renderFrames = 0; rateStarted = time; }
  applySnapshot();
  if (session && frame) {
    const reference = renderer.xr.getReferenceSpace(), viewer = frame.getViewerPose(reference);
    if (!viewer || viewer.emulatedPosition) { if (mapping.enabled) hold('头显追踪中断，请重新开始遥操'); return; }
    collectSources(frame, reference);
    if (ready && (!mapping.calibrated || calibrationRequested)) { mapping.calibrate(viewer.transform); calibrationRequested = false; panels.reset(); }
    if (mapping.enabled && (!tracking || session.visibilityState !== 'visible')) hold('追踪中断或会话失焦，请重新开始遥操');
    buttons(time, delta);
    if (ready && tracking) mapping.update(viewer.transform, controllers, time);
    rig.quaternion.copy(mapping.rotation);
    headPosition.set(viewer.transform.position.x, viewer.transform.position.y, viewer.transform.position.z).applyQuaternion(rig.quaternion);
    rig.position.copy(eye).sub(headPosition); rig.updateMatrixWorld(true);
    orientation.set(viewer.transform.orientation.x, viewer.transform.orientation.y, viewer.transform.orientation.z, viewer.transform.orientation.w);
    worldOrientation.copy(rig.quaternion).multiply(orientation);
    panels.update(eye, worldOrientation, delta, mapping.enabled);
    renderUI(time); interact(frame, reference); sendInputs();
  } else renderUI(time);
  renderer.render(scene, camera);
}
renderer.setAnimationLoop(render);

function resume() { framePending = false; if (ready) { post('activate'); post('tick'); framePending = true; } }
async function enterXR() {
  if (!supported || !ready || entering) return;
  entering = true; refresh();
  let next;
  try {
    failure = '';
    next = await navigator.xr.requestSession('immersive-vr', { requiredFeatures: ['local'] });
    calibrationRequested = true;
    renderFrames = 0; rateStarted = performance.now();
    session = next; previousCamera = { position: camera.position.clone(), quaternion: camera.quaternion.clone() };
    rig.add(camera); camera.position.set(0, 0, 0); camera.quaternion.identity(); camera.clearViewOffset(); camera.updateProjectionMatrix();
    panels.reset(); panels.group.visible = true; visual.setBodyVisibility(['head_yaw_link', 'head_pitch_link'], false);
    next.addEventListener('visibilitychange', () => {
      if (next !== session) return;
      if (next.visibilityState !== 'visible') hold('会话已暂停，请重新开始遥操');
      if (next.visibilityState === 'hidden') post('suspend'); else resume();
    });
    await renderer.xr.setSession(next);
    renderer.xr.getReferenceSpace().addEventListener('reset', () => { hold('追踪空间已重置，请重新开始遥操'); calibrationRequested = true; });
    calibrationRequested = true; document.body.classList.add('xr-presenting'); resume(); refresh();
  } catch (error) {
    if (next && renderer.xr.getSession() === next) await next.end().catch(() => {});
    restoreDesktop(); failure = `无法进入 WebXR：${error.message}`; refresh();
  } finally { entering = false; refresh(); }
}
function restoreDesktop() {
  hold('已退出 WebXR，当前仿真状态已保留'); session = null; tracking = false;
  post('suspend'); framePending = false; inputs.clear();
  panels.group.visible = false; controllers.forEach(({ root, ray }) => { root.visible = ray.visible = false; });
  scene.add(camera);
  if (previousCamera) { camera.position.copy(previousCamera.position); camera.quaternion.copy(previousCamera.quaternion); previousCamera = null; }
  visual?.setBodyVisibility(['head_yaw_link', 'head_pitch_link'], true);
  document.body.classList.remove('xr-presenting');
}
renderer.xr.addEventListener('sessionend', restoreDesktop);
enter.addEventListener('click', () => { void enterXR(); });
choice.addEventListener('change', () => { void select(choice.value); });
endEffectorChoice.addEventListener('change', () => { void select(choice.value); });
window.addEventListener('pagehide', () => { mapping.stop(); worker.terminate(); downloads.cancel(); renderer.setAnimationLoop(null); panels.dispose(); stage.dispose(); }, { once: true });
renderer.domElement.addEventListener('webglcontextlost', (event) => { event.preventDefault(); fail(new Error('图形上下文已丢失，请刷新页面')); void session?.end().catch(() => {}); });
async function detectSupport() {
  try { supported = !!navigator.xr && isSecureContext && await navigator.xr.isSessionSupported('immersive-vr'); }
  catch (error) { failure = `无法检查 WebXR：${error.message}`; }
  supportChecked = true; refresh();
}
void detectSupport();
const initialScene = sceneAlias(new URL(location.href).searchParams.get('scene'));
void select(entries.find((entry) => entry.id === initialScene)?.id || entries[0].id);
const controllerDownloads = new Downloads(() => {});
void loadControllerModels(controllerDownloads, [controllerResource]).then(([asset]) => {
  const bounds = new Box3().setFromObject(asset.scene), center = bounds.getCenter(new Vector3()), size = .16 / bounds.getSize(new Vector3()).length();
  controllers.forEach((controller, side) => {
    const model = side ? asset.scene : asset.scene.clone(true);
    model.scale.set(side ? size : -size, size, size); model.position.copy(center).multiply(model.scale).negate();
    controller.model.remove(controller.fallback); controller.fallback.geometry.dispose(); controller.fallback.material.dispose(); controller.model.add(model);
  });
}).catch((error) => { console.warn('WebXR 手柄外观加载失败，使用简化外观', error); });
