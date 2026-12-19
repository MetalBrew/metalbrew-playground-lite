import { inspect, compile, saveState, restoreState, cameraPose } from './lab.js';
import { createFilesystem } from '../create/filesystem.js';
import { msg } from '../locales/index.js';
import { loadModels, initMujoco, simulationConfiguration } from '../simulation/engine.js';
import { Downloads, manifest } from '../scenes/resources.js';
import { createMuJoCoDrag } from '../simulation/mujoco-drag.js';
import { PhysicsClock } from '../simulation/physics-clock.js';
import kernelSource from '../python/metalbrew_playground/notebook/_kernel.py?raw';
const pythonSources = import.meta.glob('../python/metalbrew_sdk/**/*.py', { query: '?raw', import: 'default', eager: true });
import { notebookResources } from './environment.js';
import { loadPython } from '../python/runtime.js';
import { notebookCameraMounts } from '../simulation/wrist-camera-mounts.js';
import { applicationMetadata } from './model.js';
import { headCamera } from './head-camera.js';
import { createRemote } from '../sim2real/worker.js';

const downloads = new Downloads((file) => send('download', file));
let generation = 0, filesystem, token = 0, mj, py, model, data, query, meta, buffers, kernel, running = false;
let stopRequested = false, cell = null, period = 0.01, lastSnapshot = 0;
const pendingComms = [];
let requestSerial = 0;
let cycleWait = null, executionTask, environment;
let application, capture, captureSerial = 0;
let commands, drag, interrupt;
const toArray = (value) => Array.isArray(value) ? value : Array.from(value.toJs());
let liftTarget = null, deadline, positionMode = false;
let owner = null, ownerSerial = 0;
let remote, remotePort, remoteVisual, backendRoute = 0;

let lastYield = 0, original, accelerated = false, recording, lastSample = 0;
const states = new Map();
function sample() {
  if (!recording || data.time < lastSample + .04 || recording.length >= 3000) return;
  recording.push({ time: data.time, qpos: Array.from(data.qpos) });
  lastSample = data.time;
}

function switchModel(next) {
  if (!original) original = { model, data, meta };
  if (next === original && model === original.model) return;
  states.clear();
  drag.dispose();
  for (const buffer of Object.values(buffers)) buffer.delete();
  query.delete();
  if (model !== original.model) { data.delete(); model.delete(); }
  ({ model, data } = next);
  if (application) Object.assign(application.runtime, { model, data });
  query = new mj.MjData(model);
  buffers = { jp: new mj.DoubleBuffer(3 * model.nv), jr: new mj.DoubleBuffer(3 * model.nv), force: new mj.DoubleBuffer(model.nv) };
  meta = { ...original.meta, nq: model.nq, nv: model.nv, movable: [...original.meta.movable],
    render_bodies: Array.from({ length: model.nbody }, (_, i) => i), cameras: { ...original.meta.cameras } };
  for (let i = original.model.nbody; i < model.nbody; i++) {
    meta.movable.push(model.body_dofnum[i] > 0 || meta.movable[model.body_parentid[i]]);
  }
  for (let i = original.model.ncam; i < model.ncam; i++) {
    const name = mj.mj_id2name(model, 7, i);
    if (name) meta.cameras[name] = { id: i, fov: model.cam_fovy[i] };
  }
  drag = createMuJoCoDrag(mj, model, data, { props: meta.objects });
  generation++;
  send('lab-model', { meta, render: next.render });
  reset();
}

function lab(input) {
  if (executionTask || remote || !data) throw Error('Requires idle SIM');
  const { action, key = 'default', steps = 1, stride = 10 } = input;
  if (input.resume) clock.start();
  if (action === 'camera') return cameraPose(mj, model, data, input.camera);
  if (action === 'apply' || action === 'preview') {
    const baseline = original?.model ?? model;
    const next = compile(mj, baseline, input);
    if (action === 'preview') {
      try {
        next.data.qpos.set(data.qpos.subarray(0, baseline.nq));
        mj.mj_forward(next.model, next.data);
        return { render: next.render, result: inspect(mj, next.model, next.data) };
      } finally { next.data.delete(); next.model.delete(); }
    }
    switchModel(next);
  } else if (action === 'revert' && original) switchModel(original);
  else if (action === 'reset') reset();
  else if (action === 'save') {
    if (states.size >= 32 && !states.has(key)) states.delete(states.keys().next().value);
    states.set(key, saveState(mj, model, data, application?.runtime, liftTarget));
  } else if (action === 'restore') liftTarget = restoreState(mj, model, data, application?.runtime, states.get(key));
  else if (action === 'start-recording') { recording = []; lastSample = -1; sample(); }
  else if (action === 'end-recording') {
    const frames = recording;
    recording = null;
    clock.start();
    return { frames };
  }
  if (input.qpos && ['forward', 'reset'].includes(action)) {
    if (input.qpos.length !== model.nq || !input.qpos.every(Number.isFinite)) throw Error('Expected nq=' + model.nq);
    data.qpos.set(input.qpos);
    data.qvel.fill(0);
    for (let j = 0; j < model.njnt; j++) if (model.jnt_type[j] <= 1) {
      const start = model.jnt_qposadr[j] + (model.jnt_type[j] ? 0 : 3);
      const q = data.qpos.subarray(start, start + 4);
      const length = Math.hypot(...q);
      if (!length) q[0] = 1;
      else for (let i = 0; i < 4; i++) q[i] /= length;
    }
    if (application) {
      meta.qadr.forEach((q, i) => { application.runtime.target[i] = data.qpos[q]; });
      application.resumeDynamics();
    }
    mj.mj_forward(model, data);
  }
  const trajectory = [];
  if (action === 'step') {
    if (input.force) {
      if (!(input.body > 0 && input.body < model.nbody)) throw Error('Specify a body ID');
      data.xfrc_applied.set(input.force, input.body * 6);
    }
    try {
      for (let i = 0; i < steps; i++) {
        stepPhysics();
        if ((i + 1) % stride === 0 && trajectory.length < 500) trajectory.push({ time: data.time, qpos: Array.from(data.qpos) });
      }
    } finally { data.xfrc_applied.fill(0); }
    mj.mj_forward(model, data);
  }
  if (input.hold) clock.stop();
  if (action !== 'inspect') snapshot();
  return { ...inspect(mj, model, data), trajectory };
}

function requestCamera(names, depth, jpeg = false, timeout) {
  if (stopRequested) throw new Error(msg.kernel.stopped);
  if (capture) throw new Error(msg.kernel.pending);
  const cameras = names.map((name) => {
    const camera = meta.cameras?.[name];
    if (!camera) throw new Error(msg.kernel.cameraMissing(name));
    return { ...camera, name };
  });
  snapshot(); mj.mj_camlight(model, data);
  const poses = cameras.map(({ id, name, fov }) => ({
    name, fov, depth, time: data.time, resolution: environment.workcell && !jpeg ? 1152 : undefined,
    position: Array.from(data.cam_xpos.slice(id * 3, id * 3 + 3)),
    rotation: Array.from(data.cam_xmat.slice(id * 9, id * 9 + 9)),
    ...(jpeg && /^head_(left|right)_camera$/.test(name) ? { profile: headCamera } : {}),
  }));
  const request = ++captureSerial;
  send('camera', { request, ...(jpeg ? { cameras: poses } : { camera: poses[0] }) });
  return new Promise((resolve, reject) => {
    const timer = timeout == null
      ? setTimeout(() => finishCapture(msg.kernel.cameraTimeout), environment.workcell ? 15000 : 5000)
      : setTimeout(() => finishCapture(null, null), timeout * 1000);
    capture = { request, resolve, reject, timer };
  });
}
function finishCapture(error, frame) {
  const { resolve, reject, timer } = capture;
  capture = null;
  clearTimeout(timer);
  if (error) reject(new Error(error)); else resolve(frame);
}
function vector(value, size) {
  const values = toArray(value);
  if (values.length !== size || !values.every(Number.isFinite)) throw new Error(msg.kernel.invalidJoints);
  return values;
}
function deviceSide(side) {
  if (!meta.hand_q?.[side]?.length) throw new Error(msg.kernel.noEndEffector);
  return meta.hand_q[side];
}
function setHand(side, values) {
  vector(values, deviceSide(side).length).forEach((value, i) => {
    const [lower, upper] = meta.hand_limits[side][i];
    const bounded = Math.max(lower, Math.min(upper, value));
    if (application) application.runtime.hands[side][i] = bounded;
    else data.ctrl[meta.hand_a[side][i]] = bounded;
  });
}
const send = (type, value = {}) => self.postMessage({ ...value, type, id: token });
const progress = (step, status) => send('progress', { step, status });
function forward(q) {
  query.qpos.set(data.qpos);
  meta.qadr.forEach((index, i) => { query.qpos[index] = q[i]; });
  query.qvel.fill(0);
  mj.mj_forward(model, query);
}
function sitePose(d, site) {
  if (site < 0) { const b = meta.wrists[-site - 1]; return [...d.xpos.slice(b * 3, b * 3 + 3), ...d.xmat.slice(b * 9, b * 9 + 9)]; }
  return [...d.site_xpos.slice(site * 3, site * 3 + 3), ...d.site_xmat.slice(site * 9, site * 9 + 9)];
}
function snapshot() {
  if (!data) return;
  if (!remote && (!original || original.model === model)) send('checkpoint', { value: { qpos: Array.from(data.qpos), qvel: Array.from(data.qvel), mocap_pos: Array.from(data.mocap_pos), mocap_quat: Array.from(data.mocap_quat), time: data.time, ...(application ? { targets: application.runtime.targets, hands: application.runtime.hands, extension: application.runtime.extension.checkpoint?.(application.runtime) } : {}) } });
  if (application) {
    application.runtime.paused = !clock.active;
    application.snapshot(token);
    lastSnapshot = performance.now();
    return;
  }
  const status = { time: data.time, running: clock.active, paused: !clock.active, contacts: data.ncon };
  const poses = new Float32Array(meta.render_bodies.length * 7);
  meta.render_bodies.forEach((body, i) => {
    poses.set(data.xpos.subarray(body * 3, body * 3 + 3), i * 7);
    poses.set(data.xquat.subarray(body * 4, body * 4 + 4), i * 7 + 3);
  });
  self.postMessage({ type: 'snapshot', id: token, poses, status }, [poses.buffer]);
  lastSnapshot = performance.now();
}
function disturbance() {
  const output = buffers.force.GetView();
  output.fill(0);
  drag.apply(buffers.force);
  return output;
}
function clearControl({ devices = true } = {}) {
  remote?.stop();
  running = false;
  deadline = undefined;
  cycleWait?.resolve(); cycleWait = null;
  if (devices) {
    if (capture) finishCapture(msg.kernel.captureEnded);
  }
  if (!drag) return; // Suspension may arrive before physics initialization.
  if (!application) meta.actuators.forEach(id => { data.ctrl[id] = 0; });
  data.qfrc_applied.fill(0);
  if (application) {
    meta.qadr.forEach((q, i) => { application.runtime.target[i] = data.qpos[q]; });
    if (devices) meta.hand_q.forEach((joints, side) => joints.forEach((q, i) => { application.runtime.hands[side][i] = data.qpos[q]; }));
  }
  drag.set(null);
  application?.runtime.extension.stop?.(application.runtime);
}
function reset() {
  if (!data) throw new Error(msg.kernel.noSimulation);
  clearControl();
  if (application) application.reset();
  else {
    mj.mj_resetData(model, data);
    meta.qadr.forEach((q, i) => { data.qpos[q] = meta.home[i]; });
    if (meta.lift) data.qpos[meta.lift.qadr] = data.ctrl[meta.lift.actuator] = liftTarget = meta.lift.home;
  }
  mj.mj_forward(model, data);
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
  // Compensate gravity between SDK sessions so free dragging starts from the displayed pose.
  if (!running && !application) {
    for (let i = 0; i < meta.dofs.length; i++) {
      const dof = meta.dofs[i];
      applied[dof] += data.qfrc_bias[dof] - meta.gains[i][1] * data.qvel[dof];
    }
  }
  if (running && positionMode && !application) meta.dofs.forEach((dof, i) => { applied[dof] += commands[4][i]; });
  data.qfrc_applied.set(applied);
  if (application) {
    // Position constraints otherwise cancel a drag on the next step. Let the
    // joint targets yield to the applied torque while the SDK is idle.
    if (!running && drag.active) {
      const { position, target } = application.runtime;
      for (let i = 0; i < target.length; i++) {
        const torque = applied[meta.dofs[i]];
        if (!torque) continue;
        const next = position[i] + meta.dt * torque / meta.gains[i][1];
        target[i] = Math.max(meta.lower[i], Math.min(meta.upper[i], next));
      }
    }
    // Interpolate an SDK position sample over its remaining physics substeps.
    const horizon = environment.workcell && cycleWait ? Math.max(meta.dt, cycleWait.time - data.time) : meta.dt;
    application.step(undefined, horizon);
  } else mj.mj_step(model, data);
  sample();
}
function afterSteps() {
  if (!data.qpos.every(Number.isFinite) || data.qvel.some((v) => !Number.isFinite(v) || Math.abs(v) > 1000)) throw new Error(msg.kernel.unstable);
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
    cycleWait?.reject(error); cycleWait = null;
    clearControl();
    send('error', { message: error.message });
  },
});
function suspend() {
  clock.stop();
  clearTimeout(remoteVisual); remoteVisual = null;
  stopRequested = true; clearControl();
}
async function yieldControl() {
  await (globalThis.scheduler?.yield?.() ?? new Promise(resolve => setTimeout(resolve, 0)));
  lastYield = performance.now();
  if (stopRequested) throw Error(msg.kernel.stopped);
}
function jointTorque(dof, i) {
  return data.qfrc_actuator[dof] + (running && positionMode ? commands[4][i] : 0);
}
const bridge = {
  get generation() { return generation; },
  get meta() { return meta; },
  get environment() { return remote ? 'real' : 'sim'; },
  get capabilities() {
    const base = remote ? ['joint_position', 'remote'] : application ? ['joint_position'] : ['mit'];
    if (Object.keys(meta.cameras).length) base.push('camera');
    if (remote) {
      if (remote.info.grippers?.length) base.push('gripper');
      if (remote.info.wuji_hand2?.length) base.push('wuji_hand2');
    } else if (meta.end_effector) base.push(meta.end_effector);
    if (meta.lift) base.push('lift');
    return [...base, 'model'];
  },
  get running() { return (remote ? remote.active : running) && !stopRequested; },
  async start(dt, positionControl, endEffector = null, options = "{}", body = true, joints = "null") {
    if (owner !== null) throw new Error(msg.kernel.controlActive);
    if (!remote && application && !positionControl) throw new Error(msg.kernel.positionOnly);
    if (stopRequested) throw new Error(msg.kernel.stopped);
    period = dt;
    if (remote) {
      await remote.start(endEffector, JSON.parse(options), body, JSON.parse(joints));
    } else {
      positionMode = positionControl;
      deadline = data.time;
      running = true;
      commands.forEach((row) => row.fill(0));
    }
    owner = ++ownerSerial;
    return owner;
  },
  stop(session, release) {
    if (session !== owner) throw new Error(msg.kernel.expired);
    clearControl({ devices: false }); snapshot();
    if (release) owner = null;
  },
  joint(name) {
    if (remote) return remote.joint(name);
    const i = meta.joints.indexOf(name);
    if (i < 0) throw new Error(msg.robot.mismatch);
    const dof = meta.dofs[i];
    return [data.qpos[meta.qadr[i]], data.qvel[dof], application ? null : jointTorque(dof, i)];
  },
  read() {
    if (remote) return remote.read(data);
    return { time: data.time, qpos: Array.from(data.qpos), qvel: Array.from(data.qvel), torque: application ? null : meta.dofs.map(jointTorque) };
  },
  positionCommand(q, torque) {
    if (remote) return remote.write(toArray(q));
    if (!running || !positionMode) throw new Error(msg.kernel.positionRequired);
    const bounded = vector(q, meta.home.length).map((value, i) => Math.max(meta.lower[i], Math.min(meta.upper[i], value)));
    if (application) {
      if (torque != null && toArray(torque).some((value) => value !== 0)) throw new Error(msg.kernel.noFeedforward);
      application.runtime.target.set(bounded); return;
    }
    const zero = bounded.map(() => 0);
    this.control((meta.position_gains || meta.gains).map((g) => g[0]), (meta.position_gains || meta.gains).map((g) => g[1]), bounded, zero, torque ?? zero);
  },
  bias(qpos, qvel, mode, command) {
    query.qpos.set(qpos == null ? data.qpos : vector(qpos, model.nq));
    if (mode === 'q') query.qvel.fill(0);
    else query.qvel.set(qvel == null ? data.qvel : vector(qvel, model.nv));
    if (command != null) {
      const rows = toArray(command);
      meta.qadr.forEach((address, i) => { query.qpos[address] = rows[2][i]; });
      if (mode === 'qd') meta.dofs.forEach((address, i) => { query.qvel[address] = rows[3][i]; });
    }
    mj.mj_forward(model, query);
    return Array.from(query.qfrc_bias);
  },
  hand(side, values) { if (remote) return remote.hand(side, toArray(values)); setHand(side, values); },
  handFeedback(side) {
    if (remote) return remote.handFeedback(side);
    const [p, e] = this.deviceState(side, 'wuji_hand2');
    return [p, e, ''];
  },
  deviceState(side, kind) {
    if (remote) return remote.deviceState(side, kind);
    const joints = deviceSide(side);
    return [joints.map((q) => data.qpos[q]), meta.hand_a[side].map((id) => data.actuator_force[id])];
  },
  liftHeight() {
    if (remote) return remote.status().lift?.height ?? null;
    if (!meta.lift) throw new Error(msg.kernel.noLift);
    return data.qpos[meta.lift.qadr];
  },
  lift(height) {
    if (remote) throw new Error(msg.kernel.liftReadOnly);
    if (!meta.lift) throw new Error(msg.kernel.noLift);
    if (height != null && (!Number.isFinite(height) || height < meta.lift.range[0] || height > meta.lift.range[1])) throw new Error(msg.kernel.liftRange);
    liftTarget = height ?? this.liftHeight();
  },
  camera(name, depth) {
    return requestCamera([name], depth);
  },
  cameraJpeg(names, timeout) { return requestCamera(toArray(names), false, true, timeout); },
  cameraFrame(name, after, timeout) { return remote.camera(name, after, timeout); },
  deviceInfo() { return remote.info; },
  deviceSnapshot() { return remote.status(); },
  control(kp, kd, position, velocity, feedforward) {
    if (remote || !running || application) throw new Error(msg.kernel.dynamicsRequired);
    commands = [kp, kd, position, velocity, feedforward].map((row) => vector(row, meta.home.length));
  },
  async cycle() {
    if (remote) return remote.cycle(period);
    if (stopRequested || !running) throw new Error(msg.kernel.stopped);
    if (cycleWait) throw new Error(msg.kernel.loopActive);
    deadline += period;
    if (accelerated) {
      cycleWait = { time: deadline, resolve() {} };
      try {
        let steps = 0;
        while (data.time + 1e-9 < deadline) {
          const previous = data.time;
          stepPhysics();
          if (!(data.time > previous) || !Number.isFinite(deadline) || ++steps > 100000) throw Error(msg.kernel.unstable);
          if (steps % 128 === 0) await yieldControl();
        }
        mj.mj_forward(model, data);
      } finally { cycleWait = null; }
      if (performance.now() - lastYield > 16) await yieldControl();
      return;
    }
    await new Promise((resolve, reject) => { cycleWait = { resolve, reject, time: deadline }; });
    if (stopRequested) throw new Error(msg.kernel.stopped);
  },
  pose(site, q) { forward(toArray(q)); return sitePose(query, site); },
  jacobian(site, q) {
    forward(toArray(q));
    if (site < 0) mj.mj_jacBody(model, query, buffers.jp, buffers.jr, meta.wrists[-site - 1]);
    else mj.mj_jacSite(model, query, buffers.jp, buffers.jr, site);
    return [buffers.jp.GetView(), buffers.jr.GetView()].flatMap((J) => [0, 1, 2].flatMap((axis) => meta.dofs.map((v) => J[axis * model.nv + v])));
  },
  base() {
    const i = meta.base;
    return [...data.xpos.slice(i * 3, i * 3 + 3), ...data.xmat.slice(i * 9, i * 9 + 9)];
  },
  selfCollision(q) {
    forward(vector(q, meta.qadr.length));
    const contacts = query.contact;
    try {
      for (let i = 0; i < query.ncon; i++) {
        const c = contacts.get(i);
        try {
          if (c.dist < 0 && [c.geom1, c.geom2].every(g => g >= 0 && robotBodies.has(model.geom_bodyid[g]))) return true;
        } finally { c.delete(); }
      }
      return false;
    } finally { contacts.delete(); }
  },
};
const robotBodies = new Set();
async function initialize(message) {
  generation++;
  token = message.id;
  progress('worker', 'done');
  environment = message.environment;
  const resources = notebookResources(environment);
  const engineTask = environment.mode === 'dynamics' && initMujoco(downloads);
  const physicsTask = (async () => {
    if (environment.mode === 'kinematic') {
      const { createApplicationBackend } = await import('../simulation/physics.js');
      application = await createApplicationBackend(environment.scene, token, { poseIK: environment.poseIK !== false });
      mj = application.mj;
      ({ model, data } = application.runtime);
      meta = applicationMetadata(mj, application.runtime);
    } else {
      [mj] = await Promise.all([engineTask, downloads.load([environment.model, environment.metadata])]);
      meta = downloads.json(environment.metadata);
      [model] = loadModels(mj, downloads.bytes(environment.model), msg.physics.loadFailed(environment.model));
      data = new mj.MjData(model);
    }
    query = new mj.MjData(model);
    const n = meta.home.length;
    meta.mode = environment.mode;
    meta.robot = environment.robot;
    meta.nv = model.nv;
    meta.nq = model.nq;
    meta.simulation = simulationConfiguration(model, meta);
    meta.sites.left_wrist = -1;
    meta.sites.right_wrist = -2;
    meta.base = mj.mj_name2id(model, mj.mjtObj.mjOBJ_BODY.value, 'base_link');
    if (meta.base < 0) throw new Error("Missing robot base_link");
    robotBodies.add(meta.base);
    for (let b = meta.base + 1; b < model.nbody; b++) {
      if (robotBodies.has(model.body_parentid[b])) robotBodies.add(b);
    }
    meta.qadr ??= Array.from({ length: n }, (_, i) => i); meta.dofs ??= meta.qadr;
    meta.actuators ??= Array.from({ length: n }, (_, i) => i);
    meta.cameras ??= {};
    const mounts = notebookCameraMounts(mj, model, meta, headCamera);
    if (mounts.some(Boolean)) meta.cameraMounts = mounts;
    // A welded child still moves when its parent has degrees of freedom.
    meta.movable = [false];
    for (let body = 1; body < model.nbody; body++) {
      meta.movable.push(model.body_dofnum[body] > 0 || meta.movable[model.body_parentid[body]]);
    }
    meta.groups ??= { right_arm: Array.from({ length: n }, (_, i) => i) };
    buffers = { jp: new mj.DoubleBuffer(3 * model.nv), jr: new mj.DoubleBuffer(3 * model.nv), force: new mj.DoubleBuffer(model.nv) };
    drag = createMuJoCoDrag(mj, model, data, { props: meta.objects });
    commands = Array.from({ length: 5 }, () => Array(n).fill(0));
    reset();
    if (message.checkpoint) {
      const saved = message.checkpoint;
      data.qpos.set(saved.qpos); data.qvel.set(saved.qvel); data.mocap_pos.set(saved.mocap_pos); data.mocap_quat.set(saved.mocap_quat); data.time = saved.time;
      if (meta.lift) liftTarget = data.qpos[meta.lift.qadr];
      if (!application) meta.hand_a.forEach((ids, side) => ids.forEach((a, i) => { data.ctrl[a] = data.qpos[meta.hand_q[side][i]]; }));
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
  const tasks = [loadPython(environment, downloads, progress), physicsTask, engineTask];
  try { [py] = await Promise.all(tasks); }
  catch (error) { downloads.cancel(); await Promise.allSettled(tasks); throw error; }
  py.registerJsModule('_metalbrew', { bridge });
  py.registerJsModule('_metalbrew_playground', {
    publish(value) {
      const event = JSON.parse(value);
      if (stopRequested && event.kind === 'error') return;
      send('kernel', { cell, ...event });
    },
  });
  for (const [path, source] of Object.entries(pythonSources)) {
    const file = `/home/pyodide/${path.slice('../python/'.length)}`;
    py.FS.mkdirTree(file.slice(0, file.lastIndexOf('/')));
    py.FS.writeFile(file, source);
  }
  py.setStdout({ batched: (text) => send('output', { cell, name: 'stdout', text: `${text}\n` }) });
  py.setStderr({ batched: (text) => send('output', { cell, name: 'stderr', text: `${text}\n` }) });
  py.setStdin({ error: true });
  py.registerJsModule('_metalbrew_notebook', {
    loadImports: (source) => py.loadPackagesFromImports(source, { messageCallback: () => {}, errorCallback: (error) => send('output', { cell, name: 'stderr', text: `${error}\n` }) }),
  });
  if (message.interrupt) { interrupt = new Uint8Array(message.interrupt); py.setInterruptBuffer(interrupt); }
  // Keep the long-lived kernel outside the reloadable project package.
  py.FS.writeFile('/home/pyodide/_metalbrew_kernel.py', kernelSource);
  kernel = py.pyimport('_metalbrew_kernel');
  filesystem = createFilesystem(py);
  filesystem.mount(message.modules);
  kernel.reset(!!remote);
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
  suspend();
  await executionTask;
  remotePort?.close();
  remotePort = null;
  remote = null;
  backendRoute = 0;
  if (interrupt) interrupt[0] = 0;
  await cancelTasks();
  cell = null;
  kernel.reset(!!remote);

  generation++;
  filesystem.mount(message.modules);
  stopRequested = false;
  token = message.id;
  states.clear(); recording = null;
  if (original && model !== original.model) switchModel(original);
  if (data) reset();
  progress('worker', 'done');
  for (const [step, keys] of Object.entries(notebookResources(environment))) {
    for (const key of keys) send('download', { key, size: manifest[key].size, loaded: manifest[key].size, cached: true, done: true });
    progress(step, 'done');
  }
  send('loaded', { meta, python: py.version });
}
async function execute(message) {
  stopRequested = false;
  if (interrupt) interrupt[0] = 0;
  accelerated = !remote && !!message.fast;
  if (accelerated) clock.stop();
  else if (!remote) clock.start();
  let success = true;
  try {
    filesystem.sync(message.changes);
    if (message.restart || accelerated) {
      await cancelTasks();
      cell = null; kernel.reset(!!remote);
      clearControl();
    }
    for (const item of message.cells) {
      if (stopRequested) break;
      cell = item.id;
      send('cell', { cell, state: 'running', count: kernel.execution_count() });
      success = await kernel.execute(item.source, cell, `cell-request-${++requestSerial}`);
      send('cell', { cell, state: stopRequested ? 'stopped' : success ? 'done' : 'error' });
      if (!success) break;
    }
  } catch (error) {
    success = false;
    if (!stopRequested) send('output', { cell, name: 'stderr', text: error.message });
    send('cell', { cell, state: stopRequested ? 'stopped' : 'error' });
  } finally {
    if (stopRequested) recording = null;
    if (accelerated && !recording) clock.start();
    accelerated = false;
    clearControl(); owner = null; snapshot();
    if (stopRequested) {
      for (const message of pendingComms.splice(0)) send('comm-done', { request: message.request });
    } else drainComms();
    try {
      const changes = filesystem.collect();
      if (changes.size) send('files', { changes });
    } catch (error) {
      success = false;
      send('output', { cell, name: 'stderr', text: error.message });
    }
    send('finished', { success, stopped: stopRequested });
    cell = null;
  }
}
self.onmessage = async ({ data: message }) => {
  try {
    if (message.type === 'load') { await initialize(message); return; }
    if (message.type === 'reuse') { await reuse(message); return; }
    if (message.id !== token) return;
    if (message.type === 'lab') {
      try { send('lab-result', { request: message.request, value: lab(message.input) }); }
      catch (error) { send('lab-result', { request: message.request, error: error.message || String(error) }); }
      return;
    }
    if (message.type === 'backend') {
      backendRoute = message.route;
      suspend(); await executionTask;
      if (interrupt) interrupt[0] = 0;
      await cancelTasks();
      if (message.route !== backendRoute) { message.port?.close(); return; }
      remotePort?.close();
      if (original && model !== original.model) switchModel(original);
      states.clear(); recording = null;
      remotePort = message.port;
      remote = remotePort ? createRemote((type, payload) => remotePort?.postMessage({ type, ...payload }), message.info, meta) : null;
      if (remote && message.state) remote.receive(message.state);
      if (remotePort) remotePort.onmessage = ({ data: payload }) => updateRemote(payload);
      if (!remote && data) reset();
      generation++; owner = null; cell = null; stopRequested = false;
      kernel.reset(!!remote);
      send('backend-ready', { backend: remote ? 'real' : 'sim', route: message.route });
      return;
    }
    if (message.type === 'camera-result') {
      if (capture && capture.request === message.request) finishCapture(message.error, message.frame);
      return;
    }
    if (message.type === 'comm') {
      pendingComms.push(message);
      if (!executionTask) drainComms();
      return;
    }
    if (message.type === 'reset-scene') {
      if (remote || executionTask) return;
      clock.stop(); clearControl();
      await cancelTasks();
      if (data) reset();
      send('scene-reset'); return;
    }
    if (message.type === 'run') {
      if (executionTask) return;
      executionTask = execute(message);
      try { await executionTask; } finally { executionTask = null; }
      return;
    }
    if (message.type === 'activate' && data && !remote) clock.start();
    else if (message.type === 'suspend') suspend();
    else if (message.type === 'stop') { stopRequested = true; clearControl(); if (!executionTask) send('finished', { stopped: true }); }
    else if (message.type === 'drag' && !remote && clock.active) drag?.set(message.value);
    else if (message.type === 'reset' && !executionTask) {
      clock.stop(); clearControl(); await cancelTasks();
      cell = null;
      if (!remote && data) reset();
      if (original && model !== original.model) switchModel(original);
      states.clear(); recording = null;
      filesystem.mount(message.files);
      kernel.reset(!!remote);
      send('reset');
    }
  } catch (error) {
    self.postMessage({ type: 'error', id: message.id, message: error.message || String(error) });
  }
};

function updateRemote(message) {
  if (!remote) return;
  if (message.type === 'remote-result') { remote.response(message); return; }
  if (message.type === 'remote-control') { remote.controlEvent(message.event); return; }
  if (message.type !== 'remote-state') return;
  remote.receive(message.state);
  if (!remoteVisual) remoteVisual = setTimeout(renderRemote, 35);
}

function renderRemote() {
  remoteVisual = null;
  try {
    const feedback = remote?.preview(data);
    if (!feedback) return;
    if (meta.lift && Number.isFinite(feedback.lift?.height)) data.qpos[meta.lift.qadr] = feedback.lift.height;
    if (meta.end_effector === 'gripper') ['left', 'right'].forEach((side, i) => {
      const angle = feedback.grippers?.[side]?.[0];
      if (Number.isFinite(angle)) data.qpos[meta.hand_q[i][0]] = angle;
    });
    if (meta.end_effector === 'wuji_hand2') meta.hand_q.forEach((indices, side) => {
      const row = feedback.hands?.[side ? 'right' : 'left'];
      if (row && !row[2] && row[0].length === indices.length) indices.forEach((q, i) => { data.qpos[q] = row[0][i]; });
    });
    mj.mj_forward(model, data); snapshot();
  } catch (error) {
    remote.stop();
    remotePort?.postMessage({ type: 'remote-fault', error: error.message });
  }
}

function drainComms() {
  for (const message of pendingComms.splice(0)) {
    cell = message.cell;
    try {
      kernel.receive(JSON.stringify(message.message), cell, message.request);
    } catch (error) {
      send('output', { cell, name: 'stderr', text: error.message });
    } finally {
      send('comm-done', { request: message.request });
      cell = null;
    }
  }
}
