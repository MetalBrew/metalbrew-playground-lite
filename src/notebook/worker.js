import { initMujoco, simulationConfiguration } from '../engine.js';
import { Downloads, manifest } from '../runtime.js';
import { initQP } from '../qp.js';
import { createMuJoCoDrag } from '../mujoco-drag.js';
import { loadCadence, loadLocus } from '../robot-inference.js';
import { Matrix4, Quaternion } from 'three';
import { PhysicsClock } from '../physics-clock.js';
const pythonSources = import.meta.glob('../python/**/*.py', { query: '?raw', import: 'default', eager: true });
import { notebookResources } from './environment.js';
import { loadPython } from '../python/runtime.js';
import { applicationMetadata, defaultTargetSite, targetForSite } from './model.js';
import { headCamera } from './head-camera.js';

const downloads = new Downloads((file) => send('download', file));
let generation = 0, sceneModules = [], token = 0, mj, py, qp, model, data, query, meta, buffers, globals, running = false;
let executing = false, stopRequested = false, cell = null, period = 0.01, lastSnapshot = 0;
let widgetRunning = false, queuedRun;
let active = false, cycleWait = null, executionTask, environment;
let application, queryModel, baseCOM, callbacks = new Map(), callbackSerial = 0;
let commands, externalJoint, externalWrench, drag, target, interrupt;
const toArray = (value) => Array.isArray(value) ? value : Array.from(value.toJs());
let locusTask, cadenceTask, liftTarget = null, revision = 0, deadline, positionMode = false;
let owner = null, ownerSerial = 0;
let optics = {};

function requestCamera(names, depth, jpeg = false) {
  if (callbacks.size) throw new Error('相机已有待处理请求');
  const cameras = names.map((name) => {
    const camera = meta.cameras?.[name];
    if (!camera) throw new Error(`模型中不存在相机 ${name}`);
    return { ...camera, name };
  });
  snapshot(); mj.mj_camlight(model, data);
  const poses = cameras.map(({ id, name, fov }) => ({
    name, fov, depth, time: data.time,
    position: Array.from(data.cam_xpos.slice(id * 3, id * 3 + 3)),
    rotation: Array.from(data.cam_xmat.slice(id * 9, id * 9 + 9)),
    ...(jpeg && /^head_(left|right)_camera$/.test(name) ? { profile: { ...headCamera, ...optics } } : {}),
  }));
  const request = ++callbackSerial;
  send('camera', { request, ...(jpeg ? { cameras: poses } : { camera: poses[0] }) });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { callbacks.delete(request); reject(new Error('虚拟相机读取超时')); }, 5000);
    callbacks.set(request, { resolve, reject, timer });
  });
}
function vector(value, size) {
  const values = toArray(value);
  if (values.length !== size || !values.every(Number.isFinite)) throw new Error('无效的关节向量');
  return values;
}
function current(result, requested) {
  if (requested !== revision) throw new Error('仿真控制已结束');
  return result;
}
function cadence() {
  return cadenceTask ??= loadCadence(downloads, meta.robot).catch((error) => { cadenceTask = null; throw error; });
}
function deviceSide(side) {
  if (!application || !meta.hand_q?.[side]?.length) throw new Error('当前模型未配置此末端执行器');
  return meta.hand_q[side];
}
function setHand(side, values) {
  vector(values, deviceSide(side).length).forEach((value, i) => {
    const [lower, upper] = meta.hand_limits[side][i];
    application.runtime.hands[side][i] = Math.max(lower, Math.min(upper, value));
  });
}
function poseMatrix(pose) {
  const rotation = new Matrix4().makeRotationFromQuaternion(new Quaternion(pose[4], pose[5], pose[6], pose[3])).elements;
  return [0, 1, 2].map((i) => [rotation[i], rotation[i + 4], rotation[i + 8], pose[i]]);
}
function poseVector(matrix) {
  const { w, x, y, z } = new Quaternion().setFromRotationMatrix(new Matrix4().set(...matrix.flat(), 0, 0, 0, 1));
  return [matrix[0][3], matrix[1][3], matrix[2][3], w, x, y, z];
}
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
  drag.apply(buffers.force);
  return output;
}
function clearControl({ devices = true } = {}) {
  running = false;
  revision++;
  deadline = undefined;
  cycleWait?.resolve(); cycleWait = null;
  if (devices) {
    liftTarget = null;
    for (const [request, task] of callbacks) {
      clearTimeout(task.timer); task.reject(new Error('相机读取已结束')); callbacks.delete(request);
    }
  }
  if (!data) return;
  data.ctrl.fill(0);
  data.qfrc_applied.fill(0);
  externalJoint.fill(0);
  if (application) {
    meta.qadr.forEach((q, i) => { application.runtime.target[i] = data.qpos[q]; });
    if (devices) meta.hand_q.forEach((joints, side) => joints.forEach((q, i) => { application.runtime.hands[side][i] = data.qpos[q]; }));
  }
  externalWrench = null; drag.set(null);
  application?.runtime.extension.stop?.(application.runtime);
}
function reset() {
  if (!data) throw new Error('此项目没有仿真场景');
  clearControl();
  if (application) application.reset();
  else { mj.mj_resetData(model, data); meta.qadr.forEach((q, i) => { data.qpos[q] = meta.home[i]; }); }
  mj.mj_forward(model, data);
  target = sitePose(data, defaultTargetSite(meta));
  snapshot();
}
function stepPhysics() {
  for (let i = 0; !application && i < meta.home.length; i++) {
    const [kp, kd, position, velocity, feedforward] = commands;
    const torque = running ? kp[i] * (position[i] - data.qpos[meta.qadr[i]]) + kd[i] * (velocity[i] - data.qvel[meta.dofs[i]]) + (positionMode ? 0 : feedforward[i]) : 0;
    data.ctrl[meta.actuators[i]] = Math.max(meta.torque_limits[i][0], Math.min(meta.torque_limits[i][1], torque));
  }
  if (meta.lift) data.ctrl[meta.lift.actuator] = liftTarget ?? meta.lift.home;
  const applied = disturbance();
  if (running && positionMode && !application) meta.dofs.forEach((dof, i) => { applied[dof] += commands[4][i]; });
  data.qfrc_applied.set(applied);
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
  interval: () => running ? Math.min(.01, period, cycleWait ? Math.max(meta.dt, cycleWait.time - data.time) : period) : .01,
  canStep: () => !running || cycleWait !== null,
  step: stepPhysics,
  afterSteps,
  error(error) {
    active = false;
    cycleWait?.reject(error); cycleWait = null;
    clearControl();
    send('error', { message: error.message });
  },
});
function activate() { if (!data) return; if (!active) { active = true; clock.start(); } }
function suspend() {
  active = false; clock.stop();
  stopRequested = true; clearControl();
}
const bridge = {
  get generation() { return generation; },
  get meta() { return meta; },
  get capabilities() {
    if (meta.mode === 'python') return [];
    const base = application ? ['joint_position'] : ['mit'];
    if (application && environment.poseIK !== false) base.push('fit_pose');
    if (Object.keys(meta.cameras).length) base.push('camera');
    if (meta.end_effector) base.push(meta.end_effector);
    if (meta.lift) base.push('lift');
    if (meta.cadence) base.push('cadence');
    return [...base, 'model', 'wrist_ik'];
  },
  get running() { return running && !stopRequested; },
  start(dt, positionControl) {
    if (owner !== null) throw new Error('仿真已有控制会话');
    if (application && !positionControl) throw new Error('此项目只提供位置控制');
    if (stopRequested) throw new Error('执行已停止');
    period = dt;
    positionMode = positionControl;
    deadline = data.time;
    running = true;
    commands.forEach((row) => row.fill(0));
    owner = ++ownerSerial;
    return owner;
  },
  stop(session, release) {
    if (session !== owner) throw new Error('仿真控制会话已过期');
    clearControl({ devices: false }); snapshot();
    if (release) owner = null;
  },
  read() {
    return { time: data.time, qpos: Array.from(data.qpos), qvel: Array.from(data.qvel), torque: application ? null : meta.dofs.map((dof, i) => data.qfrc_actuator[dof] + (running && positionMode ? commands[4][i] : 0)) };
  },
  positionCommand(q, torque) {
    if (!running || !positionMode) throw new Error('需要有效的位置控制会话');
    const bounded = vector(q, meta.home.length).map((value, i) => Math.max(meta.lower[i], Math.min(meta.upper[i], value)));
    if (application) {
      if (torque != null && toArray(torque).some((value) => value !== 0)) throw new Error('约束位置控制没有前馈力矩通道');
      application.runtime.target.set(bounded); return;
    }
    const zero = bounded.map(() => 0);
    this.control(meta.position_gains.map((g) => g[0]), meta.position_gains.map((g) => g[1]), bounded, zero, torque ?? zero);
  },
  bias(qpos, qvel, mode, command) {
    query.qpos.set(qpos == null ? data.qpos : vector(qpos, queryModel.nq));
    if (mode === 'q') query.qvel.fill(0);
    else query.qvel.set(qvel == null ? data.qvel : vector(qvel, queryModel.nv));
    if (command != null) {
      const rows = toArray(command);
      meta.qadr.forEach((address, i) => { query.qpos[address] = rows[2][i]; });
      if (mode === 'qd') meta.dofs.forEach((address, i) => { query.qvel[address] = rows[3][i]; });
    }
    mj.mj_forward(queryModel, query);
    return Array.from(query.qfrc_bias);
  },
  async wristIK(json) {
    const { targets, previous, height, previousHeight } = JSON.parse(json);
    if (application && environment.poseIK !== false) {
      if (height != null) throw new Error('当前机器人没有升降轴');
      const seed = meta.qadr.map((q) => data.qpos[q]);
      const poses = targets.map((pose, side) => {
        const [x, y, z, ...rotation] = sitePose(data, -side - 1);
        const currentPose = poseVector([x, y, z].map((value, i) => [...rotation.slice(i * 3, i * 3 + 3), value]));
        if (pose == null) return currentPose;
        return pose.length === 3 ? [...pose, ...(previous[side] ?? currentPose).slice(-4)] : pose;
      });
      const sides = targets.flatMap((pose, side) => pose == null ? [] : [side]);
      const arm = sides.length === 1 ? meta.groups[`${['left', 'right'][sides[0]]}_arm`] : null;
      const trials = arm?.length ? [new Set(arm.map((i) => meta.qadr[i])), undefined] : [undefined];
      const goalMatrices = poses.map(poseMatrix);
      for (const movable of trials) {
        const angles = application.fitPose(goalMatrices, seed, true, movable);
        forward(angles);
        const reached = sides.every((side) => {
          const [x, y, z, ...rotation] = sitePose(query, -side - 1);
          const actual = poseVector([x, y, z].map((value, i) => [...rotation.slice(i * 3, i * 3 + 3), value]));
          const goal = poses[side];
          const alignment = Math.abs(actual.slice(3).reduce((dot, q, i) => dot + q * goal[3 + i], 0));
          return Math.hypot(...actual.slice(0, 3).map((q, i) => q - goal[i])) <= .003 && alignment >= Math.cos(Math.PI / 120);
        });
        if (reached) return { targets: poses, lift: null, angles: Object.fromEntries(meta.joints.map((name, i) => [name, angles[i]])) };
      }
      return { unreachable: true };
    }
    const requested = revision;
    locusTask ??= loadLocus(mj, downloads, meta.robot).catch((error) => { locusTask = null; throw error; });
    const { solver, home, meta: reference } = current(await locusTask, requested);
    const q = reference.initial.slice();
    let delta = 0;
    if (height != null && (reference.lift_q == null || !Number.isFinite(height) || height < reference.lift_range[0] || height > reference.lift_range[1])) {
      throw new Error('升降目标超出当前机器人的行程');
    }
    if (reference.lift_q != null) {
      const oldHeight = previousHeight ?? reference.initial[reference.lift_q];
      q[reference.lift_q] = height ?? oldHeight;
      delta = q[reference.lift_q] - oldHeight;
    }
    const poses = targets.map((pose, side) => {
      const last = previous[side] ?? poseVector(home[side]);
      if (pose == null) return [last[0], last[1], last[2] + delta, ...last.slice(3)];
      return pose.length === 3 ? [...pose, ...last.slice(3)] : pose;
    });
    const joints = current(await solver.solve(poses.map(poseMatrix), q), requested);
    return {
      targets: poses,
      lift: reference.lift_q == null ? null : q[reference.lift_q],
      angles: Object.fromEntries(reference.network_names.map((name, i) => [name, joints[reference.network_joints[i]]])),
    };
  },
  async cadenceMetadata() { return (await cadence()).meta; },
  async cadence(history) {
    const requested = revision;
    const model = current(await cadence(), requested);
    return current(await model.solve(vector(history, 2 * model.meta.history * model.meta.joint_names.length)), requested);
  },
  fitPose(site, pose, q, precision) {
    if (!application) throw new Error('工具位姿拟合仅用于位置控制项目');
    const seed = vector(q, meta.home.length);
    forward(seed);
    const targets = meta.wrists.map((body) => [0, 1, 2].map((i) => [...query.xmat.slice(body * 9 + i * 3, body * 9 + i * 3 + 3), query.xpos[body * 3 + i]]).concat([[0, 0, 0, 1]]));
    const values = toArray(pose);
    if (values.length !== 12 || !values.every(Number.isFinite)) throw new Error('IK 目标位姿无效');
    if (site < 0) targets[-site - 1] = [0, 1, 2].map((i) => [...values.slice(3 + i * 3, 6 + i * 3), values[i]]).concat([[0, 0, 0, 1]]);
    else { const value = targetForSite(query, meta, site, values); targets[value.side] = value.matrix; }
    return application.fitPose(targets, seed, precision);
  },
  hand(side, values) { setHand(side, toArray(values).map((value) => meta.grippers ? value * .9 / 1.05 : value)); },
  deviceState(side) {
    const joints = deviceSide(side);
    return [joints.map((q) => data.qpos[q] * (meta.grippers ? 1.05 / .9 : 1)), meta.hand_a[side].map((id) => data.actuator_force[id])];
  },
  liftHeight() {
    if (!meta.lift) throw new Error('当前模型未配置升降柱');
    return data.qpos[meta.lift.qadr];
  },
  lift(height) {
    if (!meta.lift) throw new Error('当前模型未配置升降柱');
    if (height != null && (!Number.isFinite(height) || height < meta.lift.range[0] || height > meta.lift.range[1])) throw new Error('升降目标超出行程');
    liftTarget = height ?? this.liftHeight();
  },
  com() { return Array.from(baseCOM); },
  gravityModel(q, com) {
    queryModel.body_ipos.set(toArray(com));
    try { forward(toArray(q)); return meta.dofs.map((v) => query.qfrc_bias[v]); }
    finally { queryModel.body_ipos.set(baseCOM); }
  },
  camera(name, depth) {
    return requestCamera([name], depth);
  },
  cameraJpeg(names) { return requestCamera(toArray(names), false, true); },
  control(kp, kd, position, velocity, feedforward) {
    if (!running || application) throw new Error('需要有效的动力学控制会话');
    commands = [kp, kd, position, velocity, feedforward].map((row) => vector(row, meta.home.length));
  },
  async cycle(requireComplete) {
    if (stopRequested || !running) throw new Error('执行已停止');
    if (cycleWait) throw new Error('仿真已有控制循环');
    const requested = revision;
    deadline += period;
    await new Promise((resolve, reject) => { cycleWait = { resolve, reject, time: deadline }; });
    if (stopRequested || (requireComplete && requested !== revision)) throw new Error('执行已停止');
  },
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
  cameraOptics(focalLength, focusDistance) {
    if (!meta.cameras?.head_left_camera || !meta.cameras?.head_right_camera) throw new Error('当前场景没有头部双目相机');
    const next = { ...headCamera, ...optics };
    if (focalLength != null) {
      if (!Number.isFinite(focalLength) || focalLength <= 0) throw new Error('焦距必须为正数（mm）');
      next.focalLength = focalLength;
    }
    if (focusDistance != null) next.focusDistance = focusDistance;
    if (!Number.isFinite(next.focusDistance) || next.focusDistance <= Math.max(next.near, next.focalLength / 1000)) throw new Error('对焦距离必须大于近裁剪面和焦距（m）');
    optics = { focalLength: next.focalLength, focusDistance: next.focusDistance };
  },
  contacts() {
    const result = [], contacts = data.contact, force = new mj.DoubleBuffer(6);
    try {
      for (let i = 0; i < data.ncon; i++) { const c = contacts.get(i); try { if (c.geom1 < 0 || c.geom2 < 0) continue; mj.mj_contactForce(model, data, i, force); result.push([mj.mj_id2name(model, 5, c.geom1), mj.mj_id2name(model, 5, c.geom2), force.GetView()[0]]); } finally { c.delete(); } }
    } finally { contacts.delete(); force.delete(); }
    return result;
  },
  target(site) {
    if (site != null && meta.sites[site] !== defaultTargetSite(meta)) throw new Error('当前手柄仅提供默认末端站点');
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
  optics = {};
  generation++;
  token = message.id;
  progress('worker', 'done');
  environment = message.environment;
  const resources = notebookResources(environment);
  const engineTask = environment.mode !== 'dynamics' ? Promise.resolve() : initMujoco(downloads).then((engine) => { mj = engine; });
  const solverTask = environment.mode !== 'dynamics' ? Promise.resolve() : initQP(downloads).then((solver) => { qp = solver; });
  const physicsTask = (async () => {
    if (environment.mode === 'python') { meta = { mode: 'python' }; return; }
    if (environment.mode === 'kinematic') {
      const { createApplicationBackend } = await import('../physics.js');
      application = await createApplicationBackend(environment.scene, token, { poseIK: environment.poseIK !== false });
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
    meta.mode = environment.mode;
    meta.robot = environment.robot;
    meta.nv = model.nv;
    meta.nq = model.nq;
    meta.simulation = simulationConfiguration(model, meta);
    if (application) { meta.sites.left_wrist = -1; meta.sites.right_wrist = -2; }
    meta.qadr ??= Array.from({ length: n }, (_, i) => i); meta.dofs ??= meta.qadr;
    meta.actuators ??= Array.from({ length: n }, (_, i) => i);
    meta.cameras ??= {};
    meta.groups ??= { right_arm: Array.from({ length: n }, (_, i) => i) };
    meta.bodies ??= Object.fromEntries(Array.from({ length: model.nbody }, (_, i) => [mj.mj_id2name(model, 1, i), i]));
    buffers = { jp: new mj.DoubleBuffer(3 * model.nv), jr: new mj.DoubleBuffer(3 * model.nv), force: new mj.DoubleBuffer(model.nv) };
    drag = createMuJoCoDrag(mj, model, data);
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
  const pythonTask = loadPython(environment, downloads, progress).then((value) => { py = value; });
  const tasks = [physicsTask, engineTask, solverTask, pythonTask];
  try { await Promise.all(tasks); }
  catch (error) { downloads.cancel(); await Promise.allSettled(tasks); throw error; }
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
  downloads.release(Object.values(resources).flat());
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
  optics = {};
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
  progress('worker', 'done');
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
    clearControl(); owner = null; snapshot();
    send('finished', { success, stopped: stopRequested });
  }
}
self.onmessage = async ({ data: message }) => {
  try {
    if (message.type === 'load') { await initialize(message); return; }
    if (message.type === 'reuse') { await reuse(message); return; }
    if (message.id !== token) return;
    if (message.type === 'camera-result') { const task = callbacks.get(message.request); if (task) { callbacks.delete(message.request); clearTimeout(task.timer); if (message.error) task.reject(new Error(message.error)); else task.resolve(message.frame); } return; }
    if (message.type === 'widget') {
      if (!executing) { executionTask = widgetEvent(message); await executionTask; }
      return;
    }
    if (message.type === 'reset-scene') {
      stopRequested = true; clearControl();
      await executionTask;
      await cancelTasks();
      if (data) reset();
      send('scene-reset'); return;
    }
    if (message.type === 'run') {
      if (widgetRunning) queuedRun ??= message;
      else if (!executing) { executionTask = execute(message); await executionTask; }
      return;
    }
    if (message.type === 'activate') activate();
    else if (message.type === 'suspend') suspend();
    else if (message.type === 'stop') { stopRequested = true; clearControl(); if (!executing) send('finished', { stopped: true }); }
    else if (message.type === 'target') target = message.pose;
    else if (message.type === 'drag') drag?.set(message.value);
    else if (message.type === 'reset' && !executing) { clearControl(); await cancelTasks(); globals.destroy(); globals = py.toPy({ __name__: '__main__' }); await py.runPythonAsync('playground_notebook.clear()', { globals: py.globals }); send('reset'); }
  } catch (error) {
    console.error(error);
    send('error', { message: error?.message || String(error) });
  }
};

async function widgetEvent(message) {
  executing = widgetRunning = true; stopRequested = false; if (interrupt) interrupt[0] = 0;
  cell = message.cell;
  send('cell', { cell, state: 'running' });
  const args = py.toPy({ event: JSON.stringify(message) });
  let success = true;
  try { await py.runPythonAsync('from metalbrew_playground import notebook as playground_notebook\nawait playground_notebook.dispatch(event)', { globals: args }); send('cell', { cell, state: 'done' }); }
  catch (error) { success = false; if (!stopRequested) send('output', { cell, name: 'stderr', text: error.message }); send('cell', { cell, state: stopRequested ? 'stopped' : 'error' }); }
  finally {
    args.destroy(); executing = widgetRunning = false; clearControl(); owner = null;
    const next = queuedRun; queuedRun = null;
    if (next && success && !stopRequested) await execute(next);
    else send('finished', { success, stopped: stopRequested });
  }
}

function installModules(modules = {}) {
  for (const file of sceneModules) py.FS.unlink(file);
  sceneModules = [];
  for (const [name, source] of Object.entries(modules)) {
    const match = /^metalbrew_playground\.scenes\.([A-Z]\d{2}_[a-z_]+)\.[a-z][a-z_]*$/.exec(name);
    if (!match || match[1] !== environment.scene || source.length > 200000) throw new Error('无效的项目 Python 模块');
    const file = `/home/pyodide/${name.replaceAll('.', '/')}.py`;
    py.FS.mkdirTree(file.slice(0, file.lastIndexOf('/')));
    py.FS.writeFile(file, source); sceneModules.push(file);
  }
}
