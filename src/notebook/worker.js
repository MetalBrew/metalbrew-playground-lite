import { initMujoco, simulationConfiguration } from '../engine.js';
import { Downloads, manifest } from '../runtime.js';
import { initQP } from '../qp.js';
import { PhysicsClock } from '../physics-clock.js';
const pythonSources = import.meta.glob('../python/**/*.py', { query: '?raw', import: 'default', eager: true });
import { notebookResources } from './environment.js';
import { applicationMetadata, targetForSite } from './model.js';

const downloads = new Downloads((file) => send('download', file));
let generation = 0, sceneModules = [], token = 0, mj, py, qp, model, data, query, meta, buffers, globals, running = false;
let executing = false, stopRequested = false, cell = null, period = 0.01, lastSnapshot = 0;
let active = false, cycleWait = null, executionTask, environment;
let application, queryModel, baseCOM, callbacks = new Map(), callbackSerial = 0;
let commands, externalJoint, externalWrench, drag, target, interrupt;
const toArray = (value) => Array.isArray(value) ? value : Array.from(value.toJs());
const send = (type, value = {}) => self.postMessage({ ...value, type, id: token });
const progress = (step, status) => send('progress', { step, status });
function forward(q) {
  query.qpos.set(data.qpos);
  meta.qadr.forEach((index, i) => { query.qpos[index] = q[i]; });
  query.qvel.fill(0);
  mj.mj_forward(queryModel, query);
}
function sitePose(d, site) {
  if (site < 0) { const b = meta.wrists[-site - 1]; return [...d.xpos.slice(b * 3, b * 3 + 3), ...d.xmat.slice(b * 9, b * 9 + 9)]; }
  return [...d.site_xpos.slice(site * 3, site * 3 + 3), ...d.site_xmat.slice(site * 9, site * 9 + 9)];
}
function snapshot() {
  if (!data) return;
  send('checkpoint', { value: { qpos: Array.from(data.qpos), qvel: Array.from(data.qvel), mocap_pos: Array.from(data.mocap_pos), mocap_quat: Array.from(data.mocap_quat), time: data.time, ...(application ? { targets: application.runtime.targets, hands: application.runtime.hands, extension: application.runtime.extension.checkpoint?.(application.runtime) } : {}) } });
  if (application) { application.snapshot(token); lastSnapshot = performance.now(); return; }
  const poses = new Float32Array(meta.render_bodies.length * 7);
  meta.render_bodies.forEach((body, i) => {
    poses.set(data.xpos.subarray(body * 3, body * 3 + 3), i * 7);
    poses.set(data.xquat.subarray(body * 4, body * 4 + 4), i * 7 + 3);
  });
  self.postMessage({ type: 'snapshot', id: token, poses, status: { time: data.time, running, contacts: data.ncon } }, [poses.buffer]);
  lastSnapshot = performance.now();
}
function disturbance() {
  const output = buffers.force.GetView();
  output.set(externalJoint);
  if (externalWrench) {
    const source = externalWrench;
    const point = Array.from(data.site_xpos.subarray(source.site * 3, source.site * 3 + 3));
    mj.mj_applyFT(model, data, source.force, source.torque, point, meta.site_bodies[source.site], buffers.force);
  }
  if (drag) {
    const rotation = data.xmat.subarray(drag.body * 9, drag.body * 9 + 9);
    const position = data.xpos.subarray(drag.body * 3, drag.body * 3 + 3);
    const point = drag.point, force = drag.force;
    for (let axis = 0; axis < 3; axis++) point[axis] = position[axis] + rotation[axis * 3] * drag.local[0] + rotation[axis * 3 + 1] * drag.local[1] + rotation[axis * 3 + 2] * drag.local[2];
    mj.mj_jac(model, data, buffers.dragJp, buffers.dragJr, point, drag.body);
    const jacobian = buffers.dragJp.GetView();
    for (let axis = 0; axis < 3; axis++) {
      let velocity = 0;
      for (let joint = 0; joint < model.nv; joint++) velocity += jacobian[axis * model.nv + joint] * data.qvel[joint];
      force[axis] = drag.stiffness * (drag.target[axis] - point[axis]) - 2 * Math.sqrt(drag.stiffness) * velocity;
    }
    const scale = Math.min(1, drag.limit / (Math.hypot(...force) || 1));
    for (let axis = 0; axis < 3; axis++) force[axis] *= scale;
    mj.mj_applyFT(model, data, force, [0, 0, 0], point, drag.body, buffers.force);
  }
  return output;
}
function setDrag(value) {
  if (!value) { drag = null; return; }
  if (!drag || drag.body !== value.body) {
    const rotation = data.xmat.subarray(value.body * 9, value.body * 9 + 9);
    const delta = value.point.map((v, i) => v - data.xpos[value.body * 3 + i]);
    const local = [0, 1, 2].map((i) => rotation[i] * delta[0] + rotation[i + 3] * delta[1] + rotation[i + 6] * delta[2]);
    drag = { body: value.body, local, point: [0, 0, 0], force: [0, 0, 0] };
  }
  drag.target = value.target;
  drag.stiffness = value.stiffness;
  drag.limit = value.limit;
}
function clearControl() {
  running = false;
  if (!data) return;
  data.ctrl.fill(0);
  data.qfrc_applied.fill(0);
  externalJoint.fill(0);
  if (application) meta.qadr.forEach((q, i) => { application.runtime.target[i] = data.qpos[q]; });
  externalWrench = drag = null;
  application?.runtime.extension.stop?.(application.runtime);
}
function reset() {
  if (!data) throw new Error('此项目没有仿真场景');
  clearControl();
  if (application) application.reset();
  else { mj.mj_resetData(model, data); meta.qadr.forEach((q, i) => { data.qpos[q] = meta.home[i]; }); }
  mj.mj_forward(model, data);
  target = sitePose(data, meta.sites.right_hand_site ?? Object.values(meta.sites)[0]);
  snapshot();
}
function stepPhysics() {
  for (let i = 0; !application && i < meta.home.length; i++) {
    const [kp, kd, position, velocity, feedforward] = commands;
    const torque = running ? kp[i] * (position[i] - data.qpos[meta.qadr[i]]) + kd[i] * (velocity[i] - data.qvel[meta.dofs[i]]) + feedforward[i] : 0;
    data.ctrl[meta.actuators[i]] = Math.max(meta.torque_limits[i][0], Math.min(meta.torque_limits[i][1], torque));
  }
  data.qfrc_applied.set(disturbance());
  if (application) application.step(); else mj.mj_step(model, data);
}
function afterSteps() {
  if (!data.qpos.every(Number.isFinite) || data.qvel.some((v) => !Number.isFinite(v) || Math.abs(v) > 1000)) throw new Error('数值不稳定，请降低增益或外力后重置笔记本');
  mj.mj_forward(model, data);
  if (performance.now() - lastSnapshot >= 30) snapshot();
  if (cycleWait && data.time + 1e-9 >= cycleWait.time) { const { resolve } = cycleWait; cycleWait = null; resolve(); }
}
const clock = new PhysicsClock({
  timestep: () => meta.dt,
  interval: () => running ? Math.min(.01, period) : .01,
  step: stepPhysics,
  afterSteps,
  error(error) {
    active = false; clearControl();
    cycleWait?.reject(error); cycleWait = null;
    send('error', { message: error.message });
  },
});
function activate() { if (!data) return; if (!active) { active = true; clock.start(); } }
function suspend() {
  active = false; clock.stop();
  stopRequested = true; clearControl(); cycleWait?.resolve(); cycleWait = null;
}
const bridge = {
  get generation() { return generation; },
  get meta() { return meta; },
  get capabilities() { return meta.mode === 'python' ? [] : application ? ['joint_position', 'pose_ik', 'camera', 'gripper'] : ['mit', 'velocity_ik', 'model']; },
  get running() { return running && !stopRequested; },
  start(dt) {
    if (stopRequested) throw new Error('执行已停止');
    period = dt;
    running = true;
    commands.forEach((row) => row.fill(0));
  },
  stop() { clearControl(); snapshot(); },
  read() {
    return { time: data.time, qpos: meta.qadr.map((q) => data.qpos[q]), qvel: meta.dofs.map((v) => data.qvel[v]), torque: application ? null : meta.dofs.map((v, i) => data.actuator_force[meta.actuators[i]]) };
  },
  position(q) {
    if (!application) throw new Error('此项目使用动力学控制，请使用 control_mit');
    const values = toArray(q);
    if (values.length !== meta.home.length || !values.every(Number.isFinite)) throw new Error('无效关节目标');
    values.forEach((q, i) => { application.runtime.target[i] = Math.max(meta.lower[i], Math.min(meta.upper[i], q)); });
  },
  async solve(site, pose, q, backend, precision = false) {
    if (!application) throw new Error('双逆运动学求解器位置接口仅用于位置控制项目');
    const seed = toArray(q);
    if (seed.length !== meta.home.length || !seed.every(Number.isFinite)) throw new Error('IK 初始状态无效');
    forward(seed);
    const targets = meta.wrists.map((body) => [0, 1, 2].map((i) => [...query.xmat.slice(body * 9 + i * 3, body * 9 + i * 3 + 3), query.xpos[body * 3 + i]]).concat([[0, 0, 0, 1]]));
    const values = toArray(pose);
    if (values.length !== 12 || !values.every(Number.isFinite)) throw new Error('IK 目标位姿无效');
    if (site < 0) targets[-site - 1] = [0, 1, 2].map((i) => [...values.slice(3 + i * 3, 6 + i * 3), values[i]]).concat([[0, 0, 0, 1]]);
    else { const value = targetForSite(query, meta, site, values); targets[value.side] = value.matrix; }
    return await application.solve(targets, seed, backend, { precision });
  },
  gripper(side, value) { if (!application) throw new Error('当前模型未配置夹爪'); application.runtime.hands[side].fill(Math.max(0, Math.min(.9, value))); },
  com() { return Array.from(baseCOM); },
  gravityModel(q, com) {
    queryModel.body_ipos.set(toArray(com));
    try { forward(toArray(q)); return meta.dofs.map((v) => query.qfrc_bias[v]); }
    finally { queryModel.body_ipos.set(baseCOM); }
  },
  camera(name) {
    if (callbacks.size) throw new Error('相机已有待处理请求');
    const camera = meta.cameras?.[name]; if (!camera) throw new Error(`模型中不存在相机 ${name}`);
    snapshot(); mj.mj_camlight(model, data);
    const request = ++callbackSerial;
    send('camera', { request, camera: { ...camera, name, time: data.time, position: Array.from(data.cam_xpos.slice(camera.id * 3, camera.id * 3 + 3)), rotation: Array.from(data.cam_xmat.slice(camera.id * 9, camera.id * 9 + 9)) } });
    return new Promise((resolve, reject) => { const timer = setTimeout(() => { callbacks.delete(request); reject(new Error('虚拟相机读取超时')); }, 5000); callbacks.set(request, { resolve, reject, timer }); });
  },
  control(kp, kd, position, velocity, feedforward) {
    if (application) throw new Error('位置控制项目不接受力矩控制指令');
    commands = [kp, kd, position, velocity, feedforward].map(toArray);
    if (commands.some((row) => row.length !== meta.home.length || row.some((v) => !Number.isFinite(v)))) throw new Error('无效的控制指令');
  },
  async cycle() {
    if (stopRequested || !running) throw new Error('执行已停止');
    await new Promise((resolve, reject) => { cycleWait = { resolve, reject, time: data.time + period }; });
    if (stopRequested) throw new Error('执行已停止');
  },
  gravity(q) { forward(toArray(q)); return meta.dofs.map((v) => query.qfrc_bias[v]); },
  pose(site, q) { forward(toArray(q)); return sitePose(query, site); },
  jacobian(site, q) {
    forward(toArray(q));
    if (site < 0) mj.mj_jacBody(queryModel, query, buffers.jp, buffers.jr, meta.wrists[-site - 1]);
    else mj.mj_jacSite(queryModel, query, buffers.jp, buffers.jr, site);
    return [buffers.jp.GetView(), buffers.jr.GetView()].flatMap((J) => [0, 1, 2].flatMap((axis) => meta.dofs.map((v) => J[axis * model.nv + v])));
  },
  qp(H, f, lower, upper) {
    H = toArray(H); f = toArray(f); lower = toArray(lower); upper = toArray(upper);
    const n = f.length;
    const identity = Array.from({ length: n * n }, (_, i) => Number(Math.floor(i / n) === i % n));
    return Array.from(qp.solve(H, f, identity, upper, lower, Array(n).fill(0)));
  },
};
const playgroundBridge = {
  get generation() { return generation; },
  reset,
  contacts() {
    const result = [], contacts = data.contact, force = new mj.DoubleBuffer(6);
    try {
      for (let i = 0; i < data.ncon; i++) { const c = contacts.get(i); try { if (c.geom1 < 0 || c.geom2 < 0) continue; mj.mj_contactForce(model, data, i, force); result.push([mj.mj_id2name(model, 5, c.geom1), mj.mj_id2name(model, 5, c.geom2), force.GetView()[0]]); } finally { c.delete(); } }
    } finally { contacts.delete(); force.delete(); }
    return result;
  },
  target(site) {
    if (site !== 'right_hand_site' && site !== 'right_wrist') throw new Error('当前手柄仅提供右手目标');
    return target;
  },
  externalTorque() { const force = disturbance(); return meta.dofs.map((v) => force[v]); },
  constraintReaction() { return meta.dofs.map((v) => data.qfrc_constraint[v]); },
  externalJoint(torque) {
    if (application) throw new Error('位置项目不支持外力扰动');
    const values = toArray(torque);
    if (values.length !== meta.home.length) throw new Error('外力矩维度不匹配');
    if (!values.every(Number.isFinite)) throw new Error('外力矩必须为有限数值');
    externalJoint.fill(0); meta.dofs.forEach((v, i) => { externalJoint[v] = values[i]; });
  },
  externalWrench(site, force, torque) {
    if (application) throw new Error('位置项目不支持外力扰动');
    site = meta.sites[site];
    if (!Number.isInteger(site) || site < 0) throw new Error('外力作用站点无效');
    force = toArray(force); torque = toArray(torque);
    if (force.length !== 3 || torque.length !== 3) throw new Error('外力须为三维向量');
    if (![...force, ...torque].every(Number.isFinite)) throw new Error('外力必须为有限数值');
    externalWrench = { site, force, torque };
  },
  call(scene, method, value) {
    if (!application || scene !== application.runtime.name) throw new Error('场景接口不属于当前环境');
    const handler = application.runtime.extension.notebook?.[method];
    if (typeof handler !== 'function' || !Object.hasOwn(application.runtime.extension.notebook, method)) throw new Error('当前场景未提供此接口');
    return handler(application.runtime, value?.toJs ? value.toJs({ dict_converter: Object.fromEntries }) : value);
  },
};
async function initialize(message) {
  generation++;
  token = message.id;
  environment = message.environment;
  const resources = notebookResources(environment);
  const pythonKeys = [resources.python, ...environment.packages.map((name) => resources[name])].flat();
  const keys = Object.values(resources).flat();
  const runtimeKeys = resources.python;
  const packageDownloads = Object.fromEntries(environment.packages.map((name) => [name, downloads.load(resources[name])]));
  const engineTask = environment.mode !== 'dynamics' ? Promise.resolve() : initMujoco(downloads).then((engine) => { mj = engine; });
  const solverTask = environment.mode !== 'dynamics' ? Promise.resolve() : initQP(downloads).then((solver) => { qp = solver; });
  const physicsTask = (async () => {
    if (environment.mode === 'python') { meta = { mode: 'python' }; return; }
    if (environment.mode === 'kinematic') {
      const { createApplicationBackend } = await import('../physics.js');
      application = await createApplicationBackend(environment.scene, token);
      mj = application.mj; qp = application.qp;
      ({ model, data } = application.runtime);
      meta = applicationMetadata(mj, application.runtime);
      await downloads.load([environment.model]);
    } else {
      await Promise.all([engineTask, solverTask, downloads.load([environment.model, environment.metadata])]);
      meta = downloads.json(environment.metadata);
    }
    const vfs = new mj.MjVFS();
    mj.FS.writeFile('/notebook.mjb', downloads.bytes(environment.model));
    if (!application) { model = mj.MjModel.mj_loadModel('/notebook.mjb', vfs); data = new mj.MjData(model); }
    queryModel = mj.MjModel.mj_loadModel('/notebook.mjb', vfs);
    mj.FS.unlink('/notebook.mjb'); vfs.delete();
    query = new mj.MjData(queryModel); baseCOM = queryModel.body_ipos.slice();
    const n = meta.home.length;
    meta.mode = environment.mode; meta.robot = environment.robot;
    meta.simulation = simulationConfiguration(model, meta);
    if (application) { meta.sites.left_wrist = -1; meta.sites.right_wrist = -2; }
    meta.qadr ??= Array.from({ length: n }, (_, i) => i); meta.dofs ??= meta.qadr;
    meta.actuators ??= Array.from({ length: n }, (_, i) => i);
    meta.cameras ??= {};
    meta.groups ??= { right_arm: Array.from({ length: n }, (_, i) => i) };
    meta.bodies ??= Object.fromEntries(Array.from({ length: model.nbody }, (_, i) => [mj.mj_id2name(model, 1, i), i]));
    buffers = { jp: new mj.DoubleBuffer(3 * model.nv), jr: new mj.DoubleBuffer(3 * model.nv), dragJp: new mj.DoubleBuffer(3 * model.nv), dragJr: new mj.DoubleBuffer(3 * model.nv), force: new mj.DoubleBuffer(model.nv) };
    externalJoint = new Float64Array(model.nv);
    commands = Array.from({ length: 5 }, () => Array(n).fill(0));
    reset();
    if (message.checkpoint) {
      const saved = message.checkpoint;
      data.qpos.set(saved.qpos); data.qvel.set(saved.qvel); data.mocap_pos.set(saved.mocap_pos); data.mocap_quat.set(saved.mocap_quat); data.time = saved.time;
      if (application) {
        application.runtime.targets = saved.targets; application.runtime.hands = saved.hands;
        meta.qadr.forEach((q, i) => { application.runtime.target[i] = data.qpos[q]; });
        meta.driven_q.forEach((q, i) => { application.runtime.position[i] = data.qpos[q]; });
        const stride = model.eq_data.length / model.neq;
        meta.motion_eq.forEach((eq, i) => { model.eq_data[eq * stride] = application.runtime.position[i] - model.qpos0[meta.controlled_q[i]]; });
        if (saved.extension) application.runtime.extension.restore?.(application.runtime, saved.extension);
      }
      mj.mj_forward(model, data);
    }
    progress('simulation', 'done');
  })();
  const fetchOriginal = self.fetch;
  let stdlib;
  const pythonTask = (async () => {
    await downloads.load(runtimeKeys);
    progress('python', 'active');
    const loader = runtimeKeys.find((key) => key.endsWith('/pyodide.mjs'));
    const indexURL = new URL('.', manifest[loader].url).href;
    const [{ loadPyodide }, { default: createPyodideModule }] = await Promise.all([downloads.module(loader), downloads.module(loader.replace('pyodide.mjs', 'pyodide.asm.mjs'))]);
    stdlib = URL.createObjectURL(new Blob([downloads.bytes(loader.replace('pyodide.mjs', 'python_stdlib.zip'))]));
    self.fetch = (input, options) => {
      const url = typeof input === 'string' ? input : input.url || String(input);
      const key = pythonKeys.find((key) => new URL(manifest[key].url).pathname === new URL(url, indexURL).pathname);
      return key && downloads.files.get(key)?.bytes ? Promise.resolve(new Response(downloads.bytes(key), { headers: { 'Content-Type': key.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream' } })) : fetchOriginal(input, options);
    };
    py = await loadPyodide({ indexURL, createPyodideModule, stdLibURL: stdlib, lockFileContents: downloads.json(loader.replace('pyodide.mjs', 'pyodide-lock.json')), packageBaseUrl: indexURL });
    progress('python', 'done');
  })();
  const installs = new Map();
  for (const name of environment.packages) {
    const dependency = name === 'numpy' ? pythonTask : installs.get('numpy') || pythonTask;
    installs.set(name, (async () => {
      await Promise.all([pythonTask, dependency, packageDownloads[name]]);
      progress(name, 'active'); await py.loadPackage(name); progress(name, 'done');
    })());
  }
  const tasks = [physicsTask, engineTask, solverTask, pythonTask, ...installs.values(), ...Object.values(packageDownloads)];
  try { await Promise.all(tasks); }
  catch (error) { downloads.cancel(); await Promise.allSettled(tasks); throw error; }
  finally { self.fetch = fetchOriginal; if (stdlib) URL.revokeObjectURL(stdlib); }
  py.registerJsModule('_metalbrew', { bridge });
  py.registerJsModule('_metalbrew_playground', { bridge: playgroundBridge, emit: (value) => send('display', { cell, bundle: JSON.parse(value) }) });
  for (const [path, source] of Object.entries(pythonSources)) {
    const file = `/home/pyodide/${path.slice('../python/'.length)}`;
    py.FS.mkdirTree(file.slice(0, file.lastIndexOf('/')));
    py.FS.writeFile(file, source);
  }
  py.setStdout({ batched: (text) => send('output', { cell, name: 'stdout', text: `${text}\n` }) });
  py.setStderr({ batched: (text) => send('output', { cell, name: 'stderr', text: `${text}\n` }) });
  py.setStdin({ error: true });
  if (message.interrupt) { interrupt = new Uint8Array(message.interrupt); py.setInterruptBuffer(interrupt); }
  installModules(message.modules);
  await py.runPythonAsync("from metalbrew_playground import notebook as playground_notebook; playground_notebook.install()");
  globals = py.toPy({ __name__: '__main__' });
  downloads.release(keys);
  send('loaded', { meta, python: py.version });
  snapshot();
}
async function cancelTasks() {
  const context = py.toPy({});
  try {
    await py.runPythonAsync(`import asyncio
current = asyncio.current_task()
tasks = [task for task in asyncio.all_tasks() if task is not current and not task.done()]
for task in tasks:
    task.cancel()
if tasks:
    await asyncio.gather(*tasks, return_exceptions=True)
`, { globals: context });
  } finally { context.destroy(); }
}
async function reuse(message) {
  suspend();
  await executionTask;
  if (interrupt) interrupt[0] = 0;
  await cancelTasks();
  await py.runPythonAsync(`import sys
for name in list(sys.modules):
    if name.startswith('metalbrew_playground.scenes.'):
        del sys.modules[name]
`, { globals: py.globals });
  globals.destroy(); globals = py.toPy({ __name__: '__main__' });

  generation++;
  installModules(message.modules);
  period = 0.01; cell = null; stopRequested = false;
  commands?.forEach((row) => row.fill(0));
  token = message.id;
  if (data) reset();
  await py.runPythonAsync('playground_notebook.clear()', { globals: py.globals });
  for (const [step, keys] of Object.entries(notebookResources(environment))) {
    for (const key of keys) send('download', { key, size: manifest[key].size, loaded: manifest[key].size, cached: true, done: true });
    progress(step, 'done');
  }
  send('loaded', { meta, python: py.version });
}
async function execute(message) {
  if (executing) return;
  executing = true; stopRequested = false;
  if (interrupt) interrupt[0] = 0;
  if (message.restart) {
    await cancelTasks();
    globals.destroy(); globals = py.toPy({ __name__: '__main__' });
    await py.runPythonAsync('playground_notebook.clear()', { globals: py.globals });
    clearControl();
  }
  let success = true;
  try {
    for (const item of message.cells) {
      if (stopRequested) break;
      cell = item.id;
      send('cell', { cell, state: 'running' });
      const context = py.toPy({ cell_id: cell });
      try { await py.runPythonAsync('from metalbrew_playground import notebook as playground_notebook\nplayground_notebook.begin(cell_id)', { globals: context }); } finally { context.destroy(); }
      const result = await py.runPythonAsync(item.source, { globals, filename: `cell_${cell}.py` });
      if (result !== undefined) {
        const module = py.globals.get('playground_notebook'), display = module.display;
        try { display(result); } finally { display.destroy(); module.destroy(); }
        result?.destroy?.();
      }
      send('cell', { cell, state: stopRequested ? 'stopped' : 'done' });
    }
  } catch (error) {
    success = false;
    if (!stopRequested) send('output', { cell, name: 'stderr', text: error.message });
    send('cell', { cell, state: stopRequested ? 'stopped' : 'error' });
  } finally {
    executing = false;
    clearControl(); snapshot();
    send('finished', { success, stopped: stopRequested });
  }
}
self.onmessage = async ({ data: message }) => {
  try {
    if (message.type === 'load') { await initialize(message); return; }
    if (message.type === 'reuse') { await reuse(message); return; }
    if (message.id !== token) return;
    if (message.type === 'camera-result') { const task = callbacks.get(message.request); if (task) { callbacks.delete(message.request); clearTimeout(task.timer); if (message.error) task.reject(new Error(message.error)); else task.resolve(message.frame); } return; }
    if (message.type === 'widget') { executionTask = widgetEvent(message); await executionTask; return; }
    if (message.type === 'reset-scene') {
      stopRequested = true; clearControl(); cycleWait?.resolve(); cycleWait = null;
      await executionTask;
      await cancelTasks();
      if (data) reset();
      send('scene-reset'); return;
    }
    if (message.type === 'run') { executionTask = execute(message); await executionTask; return; }
    if (message.type === 'activate') activate();
    else if (message.type === 'suspend') suspend();
    else if (message.type === 'stop') { stopRequested = true; clearControl(); cycleWait?.resolve(); cycleWait = null; if (!executing) send('finished', { stopped: true }); }
    else if (message.type === 'target') target = message.pose;
    else if (message.type === 'drag') setDrag(message.value);
    else if (message.type === 'reset' && !executing) { clearControl(); await cancelTasks(); globals.destroy(); globals = py.toPy({ __name__: '__main__' }); await py.runPythonAsync('playground_notebook.clear()', { globals: py.globals }); send('reset'); }
  } catch (error) { send('error', { message: error.stack || error.message }); }
};

async function widgetEvent(message) {
  if (executing) { send('widget-busy', { widget: message.widget }); return; }
  executing = true; stopRequested = false; if (interrupt) interrupt[0] = 0;
  cell = message.cell;
  send('cell', { cell, state: 'running' });
  const args = py.toPy({ event: JSON.stringify(message) });
  let success = true;
  try { await py.runPythonAsync('from metalbrew_playground import notebook as playground_notebook\nawait playground_notebook.dispatch(event)', { globals: args }); send('cell', { cell, state: 'done' }); }
  catch (error) { success = false; if (!stopRequested) send('output', { cell, name: 'stderr', text: error.message }); send('cell', { cell, state: stopRequested ? 'stopped' : 'error' }); }
  finally { args.destroy(); executing = false; clearControl(); send('finished', { success, stopped: stopRequested }); }
}

function installModules(modules = {}) {
  for (const file of sceneModules) py.FS.unlink(file);
  sceneModules = [];
  for (const [name, source] of Object.entries(modules)) {
    if (!/^metalbrew_playground\.scenes\.[A-D]\d{2}_[a-z_]+\.(io|geometry)$/.test(name) || source.length > 200000) throw new Error('无效的项目 Python 模块');
    const file = `/home/pyodide/${name.replaceAll('.', '/')}.py`;
    py.FS.mkdirTree(file.slice(0, file.lastIndexOf('/')));
    py.FS.writeFile(file, source); sceneModules.push(file);
  }
}
