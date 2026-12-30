import { controlSessions } from '../control/session.js';
import { baseFrame, landmarkIds, measureLandmarks } from '../simulation/pose-landmarks.js';
import { checkPath } from './self-collision.js';
import { runJavaScript } from './javascript.js';
import { requireIK } from '../workspace/ik.js';
import { toBase64 } from '../authoring/base64.js';
import { sampleSensor, recordEffectors } from './rua-sensors.js';
import { wallTime } from '../create/rua/clock.js';
import { replyBuffers } from './frame-buffers.js';
import { instanceMetadata, transferJoints } from './instances.js';
import { createSceneWorld, updateStatus } from '../simulation/world.js';
import { loadSceneModule } from '../workspace/modules.js';
import { loadIdle } from '../simulation/idle.js';
import { createRobot, jawLinkage, servoPower } from '../simulation/robot.js';
import { registerCad } from '../vision/cad-pose.js';
import {
  inspect,
  sceneObjects,
  moveObject,
  geometry,
  saveController,
  restoreController,
  saveState,
  restoreState,
  cameraPose,
} from './lab.js';
import { createFilesystem } from '../workspace/filesystem.js';
import { msg } from '../locales/index.js';
import { saveCompiledModel, loadModels, initMujoco, simulationConfiguration } from '../simulation/engine.js';
import { Downloads, manifest } from '../scenes/downloads.js';
import { createMuJoCoDrag } from '../simulation/mujoco-drag.js';
import { PhysicsClock } from '../simulation/physics-clock.js';
import scriptSource from '../python/metalbrew_playground/notebook/script.py?raw';
import kernelSource from '../python/metalbrew_playground/notebook/kernel.py?raw';
const sources = import.meta.glob(
  ['../sdk/**/*.py', '../python/metalbrew_harness/{__init__,views,workspace}.py'],
  { query: '?raw', import: 'default', eager: true },
);
import { simulationResources } from './environment.js';
import { installPythonSources, loadPython, registerPackages } from '../python/runtime.js';
import { notebookCameraMounts } from '../simulation/wrist-camera-mounts.js';
import { randomUUID } from '../authoring/uuid.js';
import { createRemote } from '../sim2real/worker.js';

const downloads = new Downloads((file) => send('download', file));
let generation = 0,
  token = 0,
  mj,
  model,
  data,
  query,
  meta,
  buffers,
  idleMotion;
const workspace = client('workspace', 'workspace');
const clients = new Map([[workspace.id, workspace]]);
function client(id, app, target) {
  return { id, app, target, taskId: 0, claimed: new Map(), transports: new WeakMap(), stopped: false };
}
const executing = () => [...clients.values()].some((c) => c.run);
const waits = new Map(),
  captures = new Map();
const teleopInputs = new Map();
let teleopRequested = false;
let sceneError = '';
let lastSnapshot = 0;
const pendingComms = [];
let requestSerial = 0;
let environment;
let monitorJoints = false;
let application,
  captureSerial = 0;
let drag;
const toArray = (value) => (Array.isArray(value) ? value : value.toJs());
let ownerSerial = 0,
  instanceSerial = 0,
  transitioning = 0;
let physical = false,
  realSelection,
  selected;
const simulations = new Map(),
  devices = new Map();
const activeSlots = () => (physical ? devices : simulations);
const occupied = () => [...simulations.values()].some((slot) => slot.client);
const controlling = () => {
  for (const slot of simulations.values()) if (slot.running) return true;
  return false;
};
function slotFor(id, metadata, context) {
  const model = context.model;
  const bodies = new Set([metadata.base]);
  for (let b = metadata.base + 1; b < model.nbody; b++) if (bodies.has(model.body_parentid[b])) bodies.add(b);
  const width = metadata.home.length;
  const command = new Float64Array(5 * width);
  const slot = {
    id,
    context,
    identity: randomUUID(),
    meta: metadata,
    remote: null,
    jaws: metadata.hand_a
      .filter((ids) => ids.length === 1)
      .map(([id]) => jawLinkage(mj, model, model.actuator_trnid[2 * id])),
    bodies,
    serial: ++instanceSerial,
    position: metadata.home.slice(),
    velocity: metadata.home.map(() => 0),
    running: false,
    period: 0.01,
    owner: null,
    command,
    commands: Array.from({ length: 5 }, (_, i) => command.subarray(i * width, (i + 1) * width)),
  };
  return slot;
}

function transport(slot, owner) {
  if (owner.target && slot.id !== owner.target) throw Error('Robot outside RUA binding');
  if (owner.transports.has(slot)) return owner.transports.get(slot);
  const api = createTransport(slot, owner);
  for (const name of [
    'start',
    'cycle',
    'camera',
    'cameraJpeg',
    'solve',
    'observation',
    'cameraFrame',
    'rawViews',
    'acquireSimulation',
    'gravityCompensation',
    'holdPosition',
    'lift',
  ]) {
    const method = api[name];
    api[name] = async (...args) => {
      try {
        return await method(...args);
      } catch (error) {
        return { sdkError: error.message };
      }
    };
  }
  owner.transports.set(slot, api);
  return api;
}

let lastYield = 0,
  extension,
  createWorld,
  accelerated = false;
const states = new Map();
let profile;
async function loadProfile() {
  if (!profile) {
    await downloads.load(['notebook/physics.json']);
    profile = downloads.json('notebook/physics.json');
    downloads.release(['notebook/physics.json']);
  }
  return profile;
}
function contextFor(model) {
  return {
    model,
    data: new mj.MjData(model),
    query: new mj.MjData(model),
    buffers: {
      force: new mj.DoubleBuffer(model.nv),
    },
  };
}
function disposeContext(ctx) {
  for (const buffer of Object.values(ctx.buffers)) buffer.delete();
  ctx.query.delete();
  ctx.data.delete();
  ctx.model.delete();
}
function describe(model, spec, source) {
  const info = instanceMetadata(mj, model, profile, spec, source);
  info.cameraMounts = notebookCameraMounts(mj, model, info);
  return info;
}
function describeInstances(model, robots, physics) {
  return robots.map((spec) => {
    const source = physics.meta;
    const info = describe(model, spec, source);
    if (source?.targets && !info.lift) {
      const pose = physics.resources.poses?.[spec.effector];
      if (pose) info.home = pose.home;
      info.targets = pose?.targets ?? source.targets;
      info.head_position = source.head_position;
    }
    return info;
  });
}
function describeWorld(ctx, robots, world) {
  const { model } = ctx;
  const visualBodies = world?.visualBodies ?? [0];
  const render = geometry(mj, model, robots, visualBodies, world?.sharedGeoms);
  const movable = [false];
  for (let body = 1; body < model.nbody; body++)
    movable.push(model.body_dofnum[body] > 0 || movable[model.body_parentid[body]]);
  const meta = {
    ...world,
    dt: model.opt.timestep,
    visualBodies,
    movable,
    sceneObjects: sceneObjects(mj, model, render.robots),
    simulation: simulationConfiguration(model),
    render_bodies: Array.from({ length: model.nbody }, (_, i) => i),
  };
  delete meta.sharedGeoms;
  return { render, meta };
}

async function switchModel(input, preserve = false, startup = false, request, initial) {
  const active = clock.active;
  clock.stop();
  const previous = { model, data, query, buffers };
  const before = application?.runtime;
  let next, app;
  try {
    const compiled = initial ?? loadModels(mj, input, 'Invalid world.xml')[0];
    next = contextFor(compiled);
    const instances = describeInstances(compiled, input.robots, environment.physics);
    app = await createWorld?.(environment, compiled, next.data, instances, extension);
    const description = describeWorld(next, input.robots, app?.runtime.meta);
    app?.reset();
    const slots = new Map();
    for (const info of instances) {
      const slot = slotFor(info.id, info, next);
      slot.motors = info.joints.map((name, i) => {
        const id = mj.mj_name2id(compiled, mj.mjtObj.mjOBJ_ACTUATOR.value, info.id + '/' + name);
        compiled.actuator_forcelimited[id] = 1;
        compiled.actuator_forcerange.set(info.torque_limits[i], 2 * id);
        return id;
      });
      slot.power = servoPower(compiled, info.hand_a.flat());
      initializeRobot(slot);
      slots.set(info.id, slot);
    }
    if (preserve) {
      transferJoints(mj, previous, next);
      if (app && before) extension.transfer?.(before, app.runtime);
    }
    for (const [id, slot] of slots) {
      const old = simulations.get(id);
      if (!old || old.meta.robot !== slot.meta.robot) {
        for (const c of clients.values()) c.claimed.delete(id);
        continue;
      }
      slot.identity = old.identity;
      if (preserve) {
        if (slot.meta.end_effector === old.meta.end_effector) slot.serial = old.serial;
        restoreController(slot, saveController(old));
        slot.client = old.client;
      }
    }
    mj.mj_forward(compiled, next.data);
    if (!preserve) {
      generation++;
      for (const c of clients.values()) c.claimed.clear();
    }
    states.clear();
    drag?.dispose();
    application?.dispose();
    simulations.clear();
    for (const [id, slot] of slots) simulations.set(id, slot);
    ({ model, data, query, buffers } = next);
    application = app;
    if (previous.model) disposeContext(previous);
    if (!simulations.has(selected)) selected = simulations.keys().next().value;
    if (!preserve) teleopRequested = false;
    teleopInputs.clear();
    meta = description.meta;
    refreshInstances();
    drag = createMuJoCoDrag(mj, model, data, { props: meta.objects });
    if (!startup) {
      environment.physics.robots = input.robots;
      send('lab-model', { request, meta, render: description.render });
      snapshot();
    }
    return description.render;
  } catch (error) {
    if (next && next.model !== model) {
      app?.dispose();
      disposeContext(next);
    }
    throw error;
  } finally {
    if (active) startClock();
  }
}
function refreshInstances() {
  meta.robots = [...simulations.values()].map(({ id, identity, meta: info }) => ({
    ...info,
    id,
    identity,
    model: info.robot,
    cameras: Object.keys(info.cameras),
  }));
}
function checkpoint() {
  const value = saveState(mj, model, data, application?.runtime, simulations, selected, teleopRequested);
  value.identities = [...simulations.values()].map((slot) => [slot.id, slot.identity]);
  return value;
}
function restore(saved) {
  restoreState(mj, model, data, application?.runtime, simulations, saved);
  for (const slot of simulations.values()) {
    const { robot, client } = slot;
    if (robot.task === 'workspace' && !client) {
      sessions.assign(slot, workspace);
    } else if (client === workspace && robot.task !== 'workspace') stopSlot(slot, false);
    else if (!client && robot.task !== 'teleop') {
      if (robot.compensatedArm) robot.exit();
      else robot.release(robot.task);
    }
  }
  selected = saved.selected;
  teleopRequested = saved.teleop;
  teleopInputs.clear();
  for (const [id, identity] of saved.identities) simulations.get(id).identity = identity;
  refreshInstances();
}

async function lab(input, request) {
  if (sceneError) throw Error(sceneError);
  const { action, key = 'default', steps = 1, stride = 10 } = input;
  const reads =
    ['camera', 'inspect', 'preview', 'placement'].includes(action) && !input.hold && !input.resume;
  const moving = (action === 'hold_object' || action === 'move_object') &&
    ![...simulations.values()].some((slot) => slot.client && slot.client !== workspace);
  if (physical || !data || (!reads && (executing() || (!moving && occupied()))))
    throw Error('Requires idle SIM');
  if ((action === 'javascript' || action === 'scene_command') && (teleopRequested || transitioning))
    throw Error('Requires idle SIM');
  if (action === 'javascript') {
    const runtime = application?.runtime ?? { model, data, meta, extension };
    const result = runJavaScript(input.code, mj, runtime);
    mj.mj_forward(model, data);
    snapshot();
    return result;
  }
  if (action === 'scene_command') {
    sceneCommand(input.message);
    snapshot();
    return;
  }
  if (action === 'placement') return placementBounds();
  if (action === 'hold_object') {
    const resume = clock.active;
    clock.stop();
    snapshot();
    return { resume };
  }
  if (action === 'move_object') {
    if (!meta.sceneObjects[input.body]?.free) throw Error('Expected a free object');
    moveObject(model, data, input.body, input.pose);
    mj.mj_forward(model, data);
    snapshot();
    return;
  }
  if (input.resume) startClock();
  if (action === 'camera') return cameraPose(mj, model, data, input.camera, selected);
  if (action === 'preview') {
    const [compiled] = loadModels(mj, input, 'Invalid world.xml');
    const next = contextFor(compiled);
    try {
      transferJoints(mj, { model, data }, next);
      const { render } = describeWorld(next, input.robots, application?.runtime.meta);
      return { render, result: inspect(mj, compiled, next.data) };
    } finally {
      disposeContext(next);
    }
  }
  if (action === 'apply') await switchModel(input, input.preserve, false, request);
  else if (action === 'reset') reset();
  else if (action === 'save') {
    if (states.size >= 32 && !states.has(key)) states.delete(states.keys().next().value);
    states.set(key, checkpoint());
  } else if (action === 'restore') {
    restore(states.get(key));
    send('selection', { selected });
  }
  if (input.qpos && ['forward', 'reset'].includes(action)) {
    if (input.qpos.length !== model.nq || !input.qpos.every(Number.isFinite))
      throw Error('Expected nq=' + model.nq);
    data.qpos.set(input.qpos);
    data.qvel.fill(0);
    for (let j = 0; j < model.njnt; j++)
      if (model.jnt_type[j] <= 1) {
        const start = model.jnt_qposadr[j] + (model.jnt_type[j] ? 0 : 3);
        const q = data.qpos.subarray(start, start + 4);
        const length = Math.hypot(...q);
        if (!length) q[0] = 1;
        else for (let i = 0; i < 4; i++) q[i] /= length;
      }
    for (const slot of simulations.values()) {
      slot.robot.rebase();
      slot.position = slot.meta.qadr.map((i) => data.qpos[i]);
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
        advance(stepPhysics);
        if ((i + 1) % stride === 0 && trajectory.length < 500)
          trajectory.push({ time: data.time, qpos: Array.from(data.qpos) });
      }
    } finally {
      data.xfrc_applied.fill(0);
    }
    advance(forwardPhysics);
  }
  if (input.hold) clock.stop();
  if (action !== 'inspect') snapshot();
  return { ...inspect(mj, model, data), trajectory };
}

function requestCamera(owner, meta, names, depth, jpeg = false, timeout, sensor = false) {
  if (owner.stopped) throw new Error(msg.kernel.stopped);

  const cameras = (typeof names === 'string' ? [names] : names).map((name) => {
    const camera = meta.cameras?.[name];
    if (!camera) throw new Error(msg.kernel.cameraMissing(name));
    return { ...camera, name };
  });
  snapshot(sensor);
  mj.mj_camlight(model, data);
  const poses = cameras.map(({ id, name, fov, fisheye }, i) => ({
    name,
    fov,
    fisheye,
    depth: (Array.isArray(depth) ? depth[i] : depth) && !fisheye,
    live: sensor,
    time: data.time,
    position: Array.from(data.cam_xpos.slice(id * 3, id * 3 + 3)),
    rotation: Array.from(data.cam_xmat.slice(id * 9, id * 9 + 9)),
  }));
  const request = ++captureSerial;
  send('camera', {
    request,
    ...(jpeg ? { jpeg: poses[0] } : typeof names === 'string' ? { camera: poses[0] } : { views: poses }),
  });
  return new Promise((resolve, reject) => {
    const timer =
      timeout == null
        ? setTimeout(() => finishCapture(request, msg.kernel.cameraTimeout), 15000)
        : setTimeout(() => finishCapture(request, null, null), timeout * 1000);
    captures.set(request, { owner, resolve, reject, timer, sensor });
  });
}
function finishCapture(request, error, frame) {
  if (!captures.has(request)) return;
  const { resolve, reject, timer } = captures.get(request);
  captures.delete(request);
  clearTimeout(timer);
  if (error) reject(new Error(error));
  else resolve(frame);
}
function vector(value, size) {
  const values = toArray(value);
  if (values.length !== size || !values.every(Number.isFinite)) throw new Error(msg.kernel.invalidJoints);
  return values;
}
function deviceSide(meta, side) {
  if (!meta.hand_q?.[side]?.length) throw new Error(msg.kernel.noEndEffector);
  return meta.hand_q[side];
}
function setHand(slot, side, values) {
  const { meta } = slot;
  vector(values, deviceSide(meta, side).length).forEach((value, i) => {
    const [lower, upper] = meta.hand_limits[side][i];
    data.ctrl[meta.hand_a[side][i]] = Math.max(lower, Math.min(upper, value));
  });
}
const send = (type, value = {}, buffers = replyBuffers(value.reply)) => {
  self.postMessage({ ...value, type, id: token }, buffers);
};
const progress = (step, status) => send('progress', { step, status });
function sitePose(meta, d, site) {
  if (site < 0) {
    const b = meta.wrists[-site - 1];
    return [...d.xpos.slice(b * 3, b * 3 + 3), ...d.xmat.slice(b * 9, b * 9 + 9)];
  }
  return [...d.site_xpos.slice(site * 3, site * 3 + 3), ...d.site_xmat.slice(site * 9, site * 9 + 9)];
}
function robotStatuses() {
  return Object.fromEntries([...simulations].map(([id, slot]) => [id, slot.robot.status(slot.period)]));
}
let lastCheckpoint = -Infinity;
function snapshot(periodic = false) {
  if (!data || physical || sceneError) return;
  if (!periodic || performance.now() - lastCheckpoint >= 200) {
    send('checkpoint', { value: checkpoint() });
    lastCheckpoint = performance.now();
  }
  const focus = simulations.get(selected);
  const robots = robotStatuses(),
    statusRobot = robots[selected];
  if (application) {
    application.runtime.paused = !clock.active;
    application.runtime.robotStatus = { robot: statusRobot, robots };
  }
  if (application?.snapshot) {
    application.snapshot(token, {
      ...(monitorJoints && { qpos: data.qpos.slice() }),
      selected,
      targets: focus?.targets ?? focus?.meta.targets,
    });
    lastSnapshot = performance.now();
    return;
  }
  const status = {
    time: data.time,
    robot: statusRobot,
    robots,
    running: clock.active,
    paused: !clock.active,
    contacts: data.ncon,
  };
  const poses = new Float32Array(meta.render_bodies.length * 7);
  meta.render_bodies.forEach((body, i) => {
    poses.set(data.xpos.subarray(body * 3, body * 3 + 3), i * 7);
    poses.set(data.xquat.subarray(body * 4, body * 4 + 4), i * 7 + 3);
  });
  if (application) {
    const { runtime } = application;
    Object.assign(status, extension.snapshot?.(runtime, poses));
    updateStatus(runtime, status);
  }
  self.postMessage({ type: 'snapshot', id: token, poses, status, qpos: monitorJoints && data.qpos.slice() }, [
    poses.buffer,
  ]);
  lastSnapshot = performance.now();
  return status;
}
function disturbance() {
  const output = buffers.force.GetView();
  output.fill(0);
  drag.apply(buffers.force);
  return output;
}
const sessions = controlSessions({
  slots: activeSlots,
  notify: (value) => send('ownership', value),
  report: (robot, message) => send('robot-error', { robot, message }),
  snapshot,
});
function stopSlot(slot, retain, keepGrip = false) {
  sessions.interrupt(slot, keepGrip);
  if (!retain) sessions.release(slot, slot.client);
}
function finishControl(owner, retain = false, keepGrip = false) {
  if (!retain) owner.taskId++;
  for (const slot of activeSlots().values()) if (slot.client === owner) stopSlot(slot, retain, keepGrip);
  waits.get(owner)?.resolve();
  waits.delete(owner);
  for (const [key, capture] of captures)
    if (capture.owner === owner && (!retain || !capture.sensor)) finishCapture(key, msg.kernel.captureEnded);
}
function clearControl() {
  for (const owner of clients.values()) finishControl(owner);
}
function checkOwner(slot, owner) {
  if (slot.client !== owner || slot.releasing || owner.stopped || !owner.run || activeSlots().get(slot.id) !== slot)
    throw Error(msg.kernel.expired);
}
function releaseJoints({ motors, context: { model, data } }) {
  const bias = model.actuator_biasprm,
    ctrl = data.ctrl;
  for (const a of motors) ctrl[a] = bias[10 * a + 1] = bias[10 * a + 2] = 0;
}
function initializeRobot(slot) {
  const {
    meta,
    context: { data },
  } = slot;
  releaseJoints(slot);
  slot.power(1);
  slot.targets = undefined;
  slot.openHands = null;
  if (meta.lift) {
    data.qpos[meta.lift.qadr] = data.ctrl[meta.lift.actuator] = meta.lift.home;
    slot.liftTarget = null;
  }
  slot.robot = createRobot(meta, data);
  slot.robot.initialize(idleMotion, mj, slot.context.model);
  slot.position = meta.qadr.map((i) => data.qpos[i]);
}
function sceneCommand(input) {
  const slot = simulations.get(selected);
  if (input.type === 'reset-motion' || input.type === 'open-hands') {
    if (!slot || slot.client) throw Error('Requires an available SIM robot');
    if (input.type === 'open-hands') {
      for (const [side, limits] of slot.meta.hand_limits.entries()) {
        teleopInputs.delete('hands' + side);
        setHand(
          slot,
          side,
          limits.map(([min]) => (limits.length === 1 ? min : 0)),
        );
      }
      slot.openHands = slot.meta.hand_a.flat().map((id) => [id, data.ctrl[id]]);
    } else {
      teleopInputs.clear();
      for (let i = 0; i < model.nv; i++) {
        if (slot.bodies.has(model.dof_bodyid[i])) data.qvel[i] = data.qacc_warmstart[i] = 0;
      }
      initializeRobot(slot);
      extension.resetMotion?.(application.runtime);
    }
    mj.mj_forward(model, data);
  } else {
    if (!application || (!extension.message && !input.objectsOnly)) throw Error('Scene commands unavailable');
    application.control(input);
  }
}
function reset(publish = true) {
  if (!data) throw new Error(msg.kernel.noSimulation);
  clearControl();
  drag.set(null);
  if (application) application.reset();
  else mj.mj_resetData(model, data);
  for (const slot of simulations.values()) initializeRobot(slot);
  teleopRequested = false;
  teleopInputs.clear();
  mj.mj_forward(model, data);
  sceneError = '';
  if (publish) snapshot();
}
function biasFor(model, query, buffers) {
  if (model.ntendon) {
    mj.mj_forward(model, query);
    return query.qfrc_bias;
  }
  mj.mj_kinematics(model, query);
  mj.mj_comPos(model, query);
  mj.mj_comVel(model, query);
  mj.mj_rne(model, query, 0, buffers.force);
  return buffers.force.GetView();
}
function driveJoints({ meta, motors, commands, running, robot }, positions, velocities) {
  const bias = model.actuator_biasprm,
    ctrl = data.ctrl;
  let gravity = data.qfrc_bias;
  if (robot.compensatedArm) {
    query.qpos.set(data.qpos);
    query.qvel.fill(0);
    gravity = biasFor(model, query, buffers);
  }
  for (let i = 0; i < motors.length; i++) {
    const a = motors[i];
    const kp = running ? commands[0][i] : meta.gains[i][0] * (robot.guided[i] ? robot.stiffness : 1);
    const kd = running ? commands[1][i] : meta.gains[i][1];
    const ff = running ? commands[4][i] : gravity[meta.dofs[i]];
    const target = kp * positions[i] + kd * velocities[i] + ff;
    if (!Number.isFinite(target)) throw Error('Invalid torque for ' + meta.joints[i]);
    bias[10 * a + 1] = -kp;
    bias[10 * a + 2] = -kd;
    ctrl[a] = target;
  }
}
function updateTeleop(slot) {
  if (slot.solving) return;
  const policy = slot.ik === 'policyik';
  if (policy && slot.targets && data.time < slot.nextIK - 1e-9) return;
  let changed = false;
  for (const input of teleopInputs.values()) {
    if (input.type === 'hands') {
      if (input.values.length === slot.meta.hand_a[input.side].length)
        setHand(slot, input.side, Array.from(input.values));
    } else if (input.type === 'target') {
      slot.targets ??= structuredClone(slot.meta.targets);
      slot.targets[input.side] = input.pose;
      slot.yaw = input.yaw;
      changed = true;
    } else extension.input?.(application.runtime, input);
  }
  teleopInputs.clear();
  const poses = slot.targets;
  if (!changed && !(poses && slot.adjusting)) return;
  slot.nextIK = data.time + 0.01;
  const app = application;
  slot.solving = true;
  const q = slot.ikStart ??= new Float64Array(17);
  for (let i = 0; i < q.length; i++) q[i] = data.qpos[slot.meta.qadr[i]];
  app
    .solveTeleop(poses, q, slot.yaw, slot.ik)
    .then((result) => {
      if (simulations.get(selected) !== slot || slot.robot.task !== 'teleop' || slot.targets !== poses)
        return;
      const hold = slot.robot.hold;
      slot.adjusting = policy && result.some((v, i) => Math.abs(v - hold[i]) > 1e-7);
      for (let i = 0; i < result.length; i++) hold[i] = result[i];
    })
    .catch((error) => {
      if (slot.targets === poses) faultSlot(slot, error);
    })
    .finally(() => {
      slot.solving = false;
    });
}
function faultSlot(slot, error) {
  if (simulations.get(slot.id) !== slot) return;
  sessions.idle(slot);
  slot.robot.fault(error.message);
  releaseJoints(slot);
  slot.power(0);
  send('robot-error', { robot: slot.id, message: error.message });
}
function stepRobot(slot) {
  const { meta, robot, position, velocity } = slot;
  if (teleopRequested && slot.id === selected && !robot.task) sessions.teleop(slot, true);
  const idle = robot.update();
  if (slot.openHands) {
    if (robot.state !== 'IDLE') slot.openHands = null;
    else for (const [id, value] of slot.openHands) data.ctrl[id] = value;
  }
  if (slot.liftTarget != null) data.ctrl[meta.lift.actuator] = slot.liftTarget;
  if (!idle && robot.state !== 'RUN') {
    releaseJoints(slot);
    slot.power(robot.ramp(data.qfrc_applied));
    return;
  }
  slot.power(1);
  if (idle) {
    idle.position.forEach((q, i) => {
      position[i] = q;
    });
    driveJoints(slot, idle.position, idle.velocity);
    return;
  }
  if (
    slot.id === selected &&
    robot.task === 'teleop' &&
    (teleopInputs.size || (slot.adjusting && slot.targets))
  ) updateTeleop(slot);
  const target = slot.running ? slot.commands[2] : robot.hold;
  if (slot.running && !slot.positionMode) return driveJoints(slot, target, slot.commands[3]);
  let horizon = slot.running ? Math.max(meta.dt, slot.client.deadline - data.time) : meta.dt;
  for (let i = 0; i < target.length; i++) {
    if (robot.guided[i] && !robot.holding) {
      target[i] = position[i] = data.qpos[meta.qadr[i]];
      velocity[i] = 0;
      continue;
    }
    if (!slot.running && robot.task === 'teleop' && drag.active) {
      const torque = data.qfrc_applied[meta.dofs[i]];
      if (torque)
        target[i] = Math.max(
          meta.lower[i],
          Math.min(meta.upper[i], position[i] + (meta.dt * torque) / meta.gains[i][1]),
        );
    }
    velocity[i] = target[i] - position[i];
    if (meta.speed) horizon = Math.max(horizon, Math.abs(velocity[i]) / meta.speed[i]);
  }
  for (let i = 0; i < target.length; i++) {
    velocity[i] /= horizon;
    position[i] += velocity[i] * meta.dt;
  }
  driveJoints(slot, position, velocity);
}
function stepPhysics() {
  data.qfrc_applied.set(disturbance());
  for (const slot of simulations.values()) {
    try {
      stepRobot(slot);
    } catch (error) {
      faultSlot(slot, error);
    }
  }
  if (application) application.stepWorld();
  else mj.mj_step(model, data);
}
function forwardPhysics() {
  if (!data.qpos.every(Number.isFinite) || data.qvel.some((v) => !Number.isFinite(v) || Math.abs(v) > 1000))
    throw new Error(msg.kernel.unstable);
  mj.mj_forward(model, data);
}
const effectorRecorders = new Set();
function afterSteps(elapsed) {
  forwardPhysics();
  application?.afterSteps(elapsed);
  for (const tick of effectorRecorders) tick(data.time);
  if (performance.now() - lastSnapshot >= 30) snapshot(true);
  for (const [owner, wait] of waits)
    if (wait.robot ? wait.robot.state !== 'BUSY' : data.time + 1e-9 >= wait.time) {
      waits.delete(owner);
      wait.resolve();
    }
}
const clock = new PhysicsClock({
  timestep: () => meta.dt,
  interval() {
    let dt = 0.01;
    for (const wait of waits.values())
      if (!wait.robot) dt = Math.min(dt, Math.max(meta.dt, wait.time - data.time));
    return dt;
  },
  canStep: () => waits.size > 0 || (!transitioning && !controlling()),
  step: stepPhysics,
  afterSteps,
  error: failScene,
});
function startClock() {
  if (!sceneError && !physical) clock.start();
}
function advance(step, elapsed) {
  if (sceneError) throw Error(sceneError);
  try {
    step(elapsed);
  } catch (error) {
    throw failScene(error);
  }
}
function failScene(error) {
  if (sceneError || physical) return error;
  sceneError = error.message || String(error);
  for (const wait of waits.values()) wait.reject(error);
  suspend();
  drag?.set(null);
  teleopRequested = false;
  teleopInputs.clear();
  for (const slot of simulations.values()) {
    slot.targets = undefined;
    sessions.teleop(slot, false);
  }
  send('scene-error', { message: sceneError });
  return error;
}
function suspend() {
  clock.stop();
  for (const owner of clients.values()) owner.stopped = true;
  clearControl();
}
async function yieldControl(owner) {
  await (globalThis.scheduler?.yield?.() ?? new Promise((resolve) => setTimeout(resolve, 0)));
  lastYield = performance.now();
  if (owner.stopped) throw Error(msg.kernel.stopped);
}
async function acquireSimulation(slot, owner) {
  sessions.acquire(slot, owner);
  try {
    if (owner.target) startClock();
    await enterSimulation(slot, owner);
  } catch (error) {
    if (slot.client === owner) stopSlot(slot, false);
    throw error;
  }
}
async function enterSimulation(slot, owner) {
  const { robot } = slot;
  if (robot.state === 'STBY' || robot.phase === 'ramp_down' || robot.phase === 'ramp_up')
    throw Error(msg.kernel.awaitIdle);
  if (robot.task !== owner.app) {
    if (!robot.acquire(owner.app)) throw Error(msg.kernel.controlActive);
    await finishTransition(robot, owner);
  }
  if (robot.task !== owner.app || robot.state !== 'RUN') throw Error(msg.kernel.stopped);
}
function canFastForward(owner) {
  return !owner.target && !owner.runningNotebook && simulations.size === 1;
}
async function finishTransition(robot, owner) {
  transitioning++;
  try {
    if (accelerated || canFastForward(owner)) {
      while (robot.state === 'BUSY') {
        const start = data.time;
        for (let i = 0; i < 64 && robot.state === 'BUSY'; i++) advance(stepPhysics);
        advance(afterSteps, data.time - start);
        if (robot.state === 'BUSY' && performance.now() - lastYield > 16) await yieldControl(owner);
      }
    } else if (robot.state === 'BUSY') {
      if (waits.has(owner)) throw Error(msg.kernel.loopActive);
      await new Promise((resolve, reject) => waits.set(owner, { robot, resolve, reject }));
    }
    if (owner.stopped) throw Error(msg.kernel.stopped);
  } finally {
    transitioning--;
    owner.deadline = data.time;
  }
}
function commandSent(owner) {
  if (!owner.commandSent && owner.target)
    send('rua-start', { session: owner.id, time: physical ? wallTime() : data.time });
  owner.commandSent = true;
}
function createTransport(slot, owner) {
  const { meta, remote } = slot;
  const { model, data, query, buffers } = slot.context;
  const channels = {};
  let landmarks;
  const handTargets = {};
  for (const side of ['head', 'left', 'right']) {
    if (remote) {
      const key = 'observation.images.' + (side === 'head' ? 'global' : side + '_wrist');
      if (Object.hasOwn(remote.info.cameras, key)) channels[side] = key;
    } else {
      const suffix = side === 'head' ? 'head_camera' : side + '_wrist_camera';
      const name = Object.keys(meta.cameras).find((key) => key.split('/').at(-1) === suffix);
      if (name) channels[side] = name;
    }
  }
  const jointTorque = (dof) => data.qfrc_actuator[dof] + data.qfrc_applied[dof];
  function cameraFor(name) {
    for (const key in meta.cameras) if (key === name || key.endsWith('/' + name)) return meta.cameras[key];
  }
  async function observation(name) {
    if (!Object.hasOwn(remote.info.cameras, name)) throw Error('Camera unavailable');
    const { q, ...frame } = await remote.observation(name);
    if (owner.target) frame.time = wallTime();
    const channel = name === 'observation.images.global' ? 'head' : name.split('.').at(-1);
    const camera = cameraFor(channel + '_camera');
    if (!camera) return { ...frame, sync: 'missing-link' };
    frame.fov = model.cam_fovy[camera.id];
    if (!q) return frame;
    forward(q);
    mj.mj_camlight(model, query);
    const base = meta.base,
      id = camera.id;
    const link = [
      ...query.xpos.subarray(base * 3, base * 3 + 3),
      ...query.xmat.subarray(base * 9, base * 9 + 9),
      ...query.cam_xpos.subarray(id * 3, id * 3 + 3),
      ...query.cam_xmat.subarray(id * 9, id * 9 + 9),
    ];
    return { ...frame, link, sync: 'current-state-estimate' };
  }
  function forward(q, side, fingers) {
    query.qpos.set(data.qpos);
    if (q) {
      for (let i = 0; i < meta.qadr.length; i++) {
        if (!remote || Number.isFinite(q[i])) query.qpos[meta.qadr[i]] = q[i];
      }
    }
    if (fingers)
      meta.hand_q[side].forEach((index, i) => {
        query.qpos[index] = fingers[i];
      });
    mj.mj_kinematics(model, query);
  }
  return {
    id: slot.id,
    get serial() {
      return slot.serial;
    },
    meta,
    acquireSimulation: () => acquireSimulation(slot, owner),
    async gravityCompensation(side) {
      const indices = meta.groups[side + '_arm'];
      if (!['left', 'right'].includes(side) || !indices?.length) throw Error('Unknown arm');
      if (slot.owner !== null || slot.releasing || !owner.run || owner.stopped)
        throw Error(msg.kernel.controlActive);
      if ((remote ?? slot.robot).compensatedArm === side && slot.client === owner) return;
      if ((remote ?? slot.robot).compensatedArm) throw Error(msg.robot.guiding);
      if (remote) {
        const owned = slot.client === owner;
        sessions.acquire(slot, owner);
        try {
          await remote.gravityCompensation(side, indices.map((i) => meta.joints[i]));
          checkOwner(slot, owner);
        } catch (error) {
          if (!owned && slot.client === owner) stopSlot(slot, false);
          throw error;
        }
      } else {
        await acquireSimulation(slot, owner);
        startClock();
        await slot.robot.compensate(side);
        checkOwner(slot, owner);
      }
      commandSent(owner);
      snapshot();
    },
    async holdPosition(side) {
      checkOwner(slot, owner);
      if (slot.owner !== null || slot.releasing) throw Error(msg.kernel.controlActive);
      if (!remote) startClock();
      await sessions.hold(slot, side);
      checkOwner(slot, owner);
      snapshot();
    },
    get compensatedArm() {
      return remote ? remote.compensatedArm : slot.robot.compensatedArm;
    },
    get cameraInfo() {
      const info = {};
      for (const [side, key] of Object.entries(channels)) {
        const camera = remote ? null : meta.cameras[key];
        info[side] = {
          depth: !remote && !camera.fisheye,
          calibrated: !!remote || !camera.fisheye,
          resolution: remote ? remote.info.cameras[key] : camera.resolution,
        };
      }
      return info;
    },
    get environment() {
      return remote ? 'real' : 'sim';
    },
    get capabilities() {
      const base = remote ? ['mit', 'remote'] : ['mit'];
      if (!remote || remote.info.gravity_compensation) base.push('gravity_compensation');
      if (remote ? Object.keys(remote.info.cameras).length : Object.keys(meta.cameras).length)
        base.push('camera');
      if (remote) {
        if (remote.info.grippers?.length) base.push('gripper');
        if (remote.info.wuji_hand2?.length) base.push('wuji_hand2');
      } else if (meta.end_effector) base.push(meta.end_effector);
      if (remote ? remote.info.lift : meta.lift) base.push('lift');
      return [...base, 'model'];
    },
    get running() {
      return (
        slot.client === owner &&
        slot.owner !== null &&
        (remote ? remote.active : slot.running) &&
        !owner.stopped
      );
    },
    async start(dt, positionControl, endEffector = null, hands = '[]', body = true, joints = 'null') {
      if (slot.owner !== null) throw new Error(msg.kernel.controlActive);
      if ((remote ?? slot.robot).compensatedArm) throw Error(msg.robot.guiding);
      if (owner.stopped) throw new Error(msg.kernel.stopped);
      if (remote) {
        const owned = slot.client === owner;
        sessions.acquire(slot, owner);
        try {
          await remote.start(endEffector, JSON.parse(hands), body, JSON.parse(joints));
        } catch (error) {
          if (!owned && !remote.active && slot.client === owner && !owner.interrupted) stopSlot(slot, false);
          throw error;
        }
      } else {
        await acquireSimulation(slot, owner);
        slot.positionMode = positionControl;
        owner.deadline = data.time;
        slot.running = true;
        slot.wroteBody = false;
        slot.command.fill(0);
        meta.qadr.forEach((q, i) => {
          [slot.commands[0][i], slot.commands[1][i]] = meta.gains[i];
          slot.commands[2][i] = data.qpos[q];
          slot.commands[4][i] = data.qfrc_bias[meta.dofs[i]];
        });
      }
      checkOwner(slot, owner);
      slot.period = dt;
      slot.owner = ++ownerSerial;
      return slot.owner;
    },
    stop(session, release) {
      if (remote && owner.stopped) return;
      if (slot.client !== owner || session !== slot.owner) throw new Error(msg.kernel.expired);
      stopSlot(slot, release, true);
      snapshot();
    },
    joint(name) {
      if (remote) return remote.joint(name);
      const i = meta.joints.indexOf(name);
      if (i < 0) throw new Error(msg.robot.mismatch);
      const dof = meta.dofs[i];
      return [data.qpos[meta.qadr[i]], data.qvel[dof], jointTorque(dof)];
    },
    read() {
      if (remote) return remote.read(data);
      return {
        time: data.time,
        qpos: data.qpos,
        qvel: data.qvel,
        torque: meta.dofs.map(jointTorque),
      };
    },
    bias(qpos, qvel, mode, command) {
      if (remote && !command && qpos == null) {
        const sample = remote.read(data);
        qpos = sample.qpos;
        qvel ??= sample.qvel;
      }
      query.qpos.set(qpos == null ? data.qpos : vector(qpos, model.nq));
      if (mode === 'q' || (qvel == null && qpos != null)) query.qvel.fill(0);
      else query.qvel.set(qvel == null ? data.qvel : vector(qvel, model.nv));
      if (command != null) {
        const buffer = command.getBuffer();
        try {
          const q = query.qpos,
            v = query.qvel,
            n = meta.qadr.length;
          for (let i = 0; i < n; i++) {
            q[meta.qadr[i]] = buffer.data[i];
            if (mode === 'qd') v[meta.dofs[i]] = buffer.data[n + i];
          }
        } finally {
          buffer.release();
        }
      }
      return biasFor(model, query, buffers);
    },
    hand(side, values) {
      checkOwner(slot, owner);
      if (remote) return remote.hand(side, toArray(values));
      setHand(slot, side, values);
      commandSent(owner);
    },
    sendTools() {
      checkOwner(slot, owner);
      Object.assign(handTargets, remote.sendTools());
      commandSent(owner);
    },
    jawTargets() {
      if (remote) return remote.jawTargets();
      if (meta.end_effector !== 'gripper') throw Error('Requires grippers');
      return meta.hand_a.map(([id]) => data.ctrl[id]);
    },
    fingerTips(side, q, fingers) {
      forward(q && toArray(q), side, toArray(fingers));
      const prefix = side ? 'right/r_' : 'left/l_';
      return ['thumb', 'index_finger', 'middle_finger', 'ring_finger', 'pinky'].flatMap((name) => {
        const i = meta.sites[prefix + name + '_tip'] * 3;
        return [query.site_xpos[i], query.site_xpos[i + 1], query.site_xpos[i + 2]];
      });
    },
    handKinematics(side, fingers) {
      const tips = this.fingerTips(side, null, fingers);
      const palm = sitePose(meta, query, meta.sites[side ? 'right_tcp' : 'left_tcp']);
      return [palm, tips];
    },
    handFeedback(side) {
      if (remote) return remote.handFeedback(side);
      const [p, e] = this.deviceState(side, 'wuji_hand2');
      return [p, e, ''];
    },
    deviceState(side, kind) {
      if (remote) return remote.deviceState(side, kind);
      const joints = deviceSide(meta, side);
      return [joints.map((q) => data.qpos[q]), meta.hand_a[side].map((id) => data.actuator_force[id])];
    },
    liftStatus() {
      if (remote) return remote.status().lift;
      if (!meta.lift) throw new Error(msg.kernel.noLift);
      const height = data.qpos[meta.lift.qadr];
      const { error } = slot.robot.status(slot.period);
      return {
        height,
        position_valid: Number.isFinite(height),
        motor_enabled: slot.liftTarget != null && !error,
        faults: error ? [error] : [],
      };
    },
    lift(height) {
      if (!meta.lift) throw new Error(msg.kernel.noLift);
      if (
        height != null &&
        (!Number.isFinite(height) || height < meta.lift.range[0] || height > meta.lift.range[1])
      )
        throw new Error(msg.kernel.liftRange);
      checkOwner(slot, owner);
      commandSent(owner);
      if (remote) return remote.lift(height);
      if (height == null) data.ctrl[meta.lift.actuator] = data.qpos[meta.lift.qadr];
      slot.liftTarget = height ?? null;
    },
    camera(name, depth) {
      return requestCamera(owner, meta, name, depth);
    },
    cameraJpeg(name, timeout) {
      return requestCamera(owner, meta, name, false, true, timeout);
    },
    observation,
    async rawViews(depth, selection) {
      const requested = selection ? JSON.parse(selection) : null;
      const sides = Object.keys(channels).filter((side) => !requested || side in requested);
      if (!sides.length) return {};
      const names = sides.map((side) => channels[side]);
      if (requested) depth = sides.map((side) => requested[side]);
      const frames = remote
        ? await Promise.all(
            names.map((name) => observation(name).catch((error) => ({ error: error.message }))),
          )
        : await requestCamera(owner, meta, names, depth);
      return Object.fromEntries(sides.map((side, i) => [side, frames[i]]));
    },
    cameraFrame(name, after, timeout) {
      return remote.camera(name, after, timeout);
    },
    handSample(side) {
      const index = side === 'left' ? 0 : 1;
      const [angles, effort] = this.handFeedback(index);
      const time = this.sampleTime;
      if (!angles) return { time };
      const target = remote ? handTargets[side] : meta.hand_a[index].map((id) => data.ctrl[id]);
      return { time, angles, effort, target, tips: this.fingerTips(index, null, angles) };
    },
    jawSample(side) {
      const [position, effort] = this.deviceState(side === 'left' ? 0 : 1, 'gripper');
      return { time: this.sampleTime, drive: position[0], effort: effort[0] };
    },
    async trackFrame(cam) {
      const name = channels[cam];
      if (!name) throw Error('Camera unavailable');
      return remote ? remote.preview(name) : requestCamera(owner, meta, name, false, false, undefined, true);
    },
    deviceInfo() {
      return remote.info;
    },
    get sampleTime() {
      return remote ? remote.status().t : data.time;
    },
    deviceSnapshot() {
      return remote.status();
    },
    control(command) {
      checkOwner(slot, owner);
      if (!remote && !slot.running) throw new Error(msg.kernel.dynamicsRequired);
      const buffer = command.getBuffer();
      try {
        slot.command.set(buffer.data);
        slot.wroteBody = true;
      } finally {
        buffer.release();
      }
      if (remote) Object.assign(handTargets, remote.write(slot.commands));
      commandSent(owner);
    },
    async cycle(fast) {
      checkOwner(slot, owner);
      if (remote) return remote.cycle(slot.period);
      if (!slot.running) throw new Error(msg.kernel.stopped);
      if (waits.has(owner)) throw new Error(msg.kernel.loopActive);
      owner.deadline = Math.max(owner.deadline, data.time - meta.dt) + slot.period;
      if (accelerated || (fast && canFastForward(owner))) {
        const start = data.time;
        let steps = 0;
        while (data.time + 1e-9 < owner.deadline) {
          const previous = data.time;
          advance(stepPhysics);
          if (!(data.time > previous) || !Number.isFinite(owner.deadline) || ++steps > 100000)
            throw failScene(Error(msg.kernel.unstable));
          if (steps % 128 === 0) await yieldControl(owner);
        }
        advance(accelerated ? forwardPhysics : afterSteps, data.time - start);
        if (performance.now() - lastYield > 16) await yieldControl(owner);
        return;
      }
      await new Promise((resolve, reject) => waits.set(owner, { resolve, reject, time: owner.deadline }));
      if (owner.stopped) throw new Error(msg.kernel.stopped);
    },
    async solve(positions, path, ik) {
      requireIK(ik);
      const angles = positions.toJs({ dict_converter: Object.fromEntries });
      const targets = path.toJs();
      const { solveIK } = await import('../simulation/physics.js');
      return solveIK(mj, ik, targets, angles, () => {
        if (performance.now() - lastYield > 8) return yieldControl(owner);
      });
    },
    posture(q) {
      forward(toArray(q));
      landmarks ??= landmarkIds((name) => mj.mj_name2id(model, 1, meta.id + '/' + name));
      const frame = baseFrame(query, meta.base);
      const result = measureLandmarks(query, landmarks, frame);
      for (const side of ['left', 'right']) {
        const key = side + '_tcp';
        if (meta.sites[key] != null) result.landmarks[key] = frame.position(query.site_xpos, meta.sites[key]);
      }
      const camera = cameraFor('head_camera');
      if (camera) {
        mj.mj_camlight(model, query);
        result.eye = frame.position(query.cam_xpos, camera.id);
        result.view = frame.direction(query.cam_xmat, 9 * camera.id + 2, 3).map((x) => -x);
      }
      result.axes = meta.dofs.map((i) => frame.direction(query.xaxis, 3 * model.dof_jntid[i]));
      result.anchors = meta.dofs.map((i) => frame.position(query.xanchor, model.dof_jntid[i]));
      return result;
    },
    pose(site, q) {
      forward(toArray(q));
      return sitePose(meta, query, site);
    },
    base() {
      const i = meta.base;
      if (remote) forward();
      const source = remote ? query : data;
      return [...source.xpos.slice(i * 3, i * 3 + 3), ...source.xmat.slice(i * 9, i * 9 + 9)];
    },
    selfCollision(addresses, path, rua) {
      return checkPath(mj, slot, toArray(addresses), toArray(path), rua);
    },
  };
}

function updateDevices(added, removed, focus) {
  for (const id of removed) {
    const slot = devices.get(id);
    if (!slot) continue;
    sessions.idle(slot);
    slot.port.close();
    devices.delete(id);
    disposeContext(slot.context);
  }
  for (const { port, info, state, model: source } of added) {
    const [deviceModel] = loadModels(mj, source, 'Invalid device model');
    const metadata = instanceMetadata(mj, deviceModel, profile, source.spec);
    metadata.onlineTools = [...info.grippers, ...info.wuji_hand2];
    const slot = slotFor(info.id, metadata, contextFor(deviceModel));
    const tools = ['left', 'right']
      .map((side, i) => ({
        side,
        axes: metadata.hand_q[i],
        jaw: metadata.tools[side] === 'gripper',
      }))
      .filter(({ axes }) => axes.length);
    slot.remote = createRemote(
      (type, payload) => port.postMessage({ type, ...payload, session: slot.client?.id }),
      info,
      metadata,
      (state) => {
        const q = slot.context.data.qpos;
        if (metadata.lift && Number.isFinite(state.lift?.height)) q[metadata.lift.qadr] = state.lift.height;
        for (const { side, axes, jaw } of tools) {
          const values = jaw ? state.grippers?.[side] : state.hands?.[side]?.[0];
          if (!values) continue;
          for (let i = 0; i < axes.length; i++) if (Number.isFinite(values[i])) q[axes[i]] = values[i];
        }
        for (const update of slot.jaws) update(q);
      },
    );
    slot.port = port;
    devices.set(info.id, slot);
    if (state) slot.remote.receive(state);
    port.onmessage = ({ data }) => updateRemote(slot.remote, data);
  }
  realSelection = focus;
}

function resolve(owner, id, serial) {
  const slot = activeSlots().get(id);
  if (!slot || (serial != null && slot.serial !== serial)) throw Error('Robot unavailable: ' + id);
  return transport(slot, owner);
}

function placementBounds() {
  const regions = [];
  const positions = data.geom_xpos,
    radii = model.geom_rbound,
    types = model.geom_type;
  const mask = model.geom_contype,
    affinity = model.geom_conaffinity;
  for (let i = 0; i < model.ngeom; i++) {
    if (!types[i] || !(mask[i] || affinity[i])) continue;
    const x = positions[i * 3],
      y = positions[i * 3 + 1],
      radius = radii[i];
    if (Math.abs(x) <= radius + 0.5 && Number.isFinite(radius)) regions.push([y - radius, y + radius]);
  }
  return regions;
}

async function allocateRobot(owner, model) {
  if (
    physical ||
    controlling() ||
    transitioning ||
    [...simulations.values()].some((s) => s.client && s.client !== owner)
  )
    throw Error('Edit the SIM layout outside a control session');
  const { port1, port2 } = new MessageChannel();
  const result = new Promise((resolve, reject) => {
    port1.onmessage = ({ data }) => {
      port1.close();
      if (data.error) reject(Error(data.error));
      else resolve(data);
    };
  });
  self.postMessage({ type: 'layout', id: token, model, bounds: placementBounds(), port: port2 }, [port2]);
  const { config, source } = await result;
  if (owner.stopped) throw Error(msg.kernel.stopped);
  await switchModel(config, true);
  owner.filesystem.sync(new Map([['playground.json', source]]));
  send('layout-applied', { source, session: owner.id });
  return config.robots.at(-1).id;
}

function deviceBridge(owner) {
  const bridge = {
    get generation() {
      return generation;
    },
    get revision() {
      return instanceSerial;
    },
    get taskId() {
      return owner.taskId;
    },
    get environment() {
      return physical ? 'real' : 'sim';
    },
    get selected() {
      return owner.selected ?? (physical ? realSelection : selected);
    },
    resolve: (id, serial) => resolve(owner, id, serial),
    bind(backend, id, model, canCreate) {
      try {
        return bindDevice(backend, id, model, canCreate);
      } catch (error) {
        return { sdkError: error.message };
      }
    },
  };
  function bindDevice(backend, id, model, canCreate) {
    if (backend && backend !== bridge.environment)
      throw Error('Select ' + backend.toUpperCase() + ' in Playground');
    const matches = (slot) =>
      !model ||
      (slot.remote
        ? [slot.remote.info.model, slot.remote.info.robot]
        : [slot.meta.robot, slot.meta.robotName]
      ).includes(model);
    let slot;
    if (id != null) {
      const candidates = [...activeSlots().values()].filter(
        (item) => item.id === id || item.remote?.info.link.address === id,
      );
      if (candidates.length !== 1) throw Error('Unknown or ambiguous robot: ' + id);
      slot = candidates[0];
    } else if (backend === 'sim') {
      const candidates = [...simulations.values()].filter(
        (item) =>
          matches(item) &&
          !owner.claimed.has(item.id) &&
          !item.running &&
          (!item.client || item.client === owner) &&
          item.robot.task !== 'teleop',
      );
      slot = candidates.find((item) => item.id === bridge.selected) ?? candidates[0];
      if (!slot) {
        if (!canCreate) throw Error('Creating a SIM robot requires WebAssembly JSPI');
        const aliases = { 'Semi-MetalBrew-LV1': 'semi_lv1', 'Semi-MetalBrew-LV1-Lift': 'semi_lv1_lift' };
        const type = aliases[model] ?? model ?? simulations.get(selected)?.meta.robot ?? 'semi_lv1_lift';
        return allocateRobot(owner, type)
          .then((added) => bindDevice('sim', added, model, false))
          .catch((error) => ({ sdkError: error.message }));
      }
    } else slot = activeSlots().get(bridge.selected);
    if (!slot || !matches(slot)) throw Error('No matching robot in Playground');
    if (!physical) owner.claimed.set(slot.id, owner.cell);
    return transport(slot, owner);
  }
  return bridge;
}

function prepareEngine(environment, id) {
  const engine = async () => {
    if (environment.mode !== 'workcell') return mj ?? initMujoco(downloads);
    const module = await import('../simulation/physics.js');
    createWorld = module.createWorld;
    return module.workspaceEngine(id, environment, mj);
  };
  return Promise.all([engine(), loadIdle(), loadProfile()]);
}

async function initialize(message) {
  generation++;
  token = message.id;
  progress('worker', 'done');
  environment = message.environment;
  workspace.interrupt = message.interrupt && new Uint8Array(message.interrupt);
  const route = message.route;
  if (route?.backend === 'real') {
    physical = true;
    [mj] = await Promise.all([initMujoco(downloads), loadProfile()]);
    updateDevices(route.devices, [], route.selected);
    send('backend-ready', { backend: 'real', route: route.route });
    return;
  }
  const physics = environment.physics;
  [mj, idleMotion] = await prepareEngine(environment, token);
  if (environment.mode === 'dynamics' && physics.scripts.has('scene/scripts/physics.js')) {
    createWorld = createSceneWorld.bind(null, mj, downloads);
  }
  progress('simulation', 'active');
  const [initial] = loadModels(mj, physics.mjb ?? physics, 'Invalid world.xml');
  if (message.modelPort) saveCompiledModel(mj, initial, message.modelPort);
  delete physics.mjb;
  extension = await loadSceneModule(physics.scripts, 'physics');
  const render = await switchModel(physics, false, true, undefined, initial);
  if (message.checkpoint) restore(message.checkpoint);
  else if (extension.step || extension.beforeStep) {
    stepPhysics();
    mj.mj_forward(model, data);
  }
  progress('simulation', 'done');
  downloads.release(Object.values(simulationResources(environment)).flat());
  send('loaded', { meta, render, selected, restored: !!message.checkpoint });
  snapshot();
  if (route) send('backend-ready', { backend: 'sim', route: route.route });
}

let preparedPython,
  boot = Promise.resolve();
async function pythonBase(base, report = () => {}) {
  let downloading;
  const resources = new Downloads((file) => {
    if (!file.done && file.cached === false && !downloading)
      downloading = setTimeout(() => report({ phase: 'download' }), 120);
  });
  const progress = (name, status) => {
    if (status !== 'active') return;
    clearTimeout(downloading);
    report(name === 'python' ? { phase: 'start' } : { name });
  };
  let py;
  try {
    py = await loadPython(base, resources, progress, physical ? Object.create(null) : self);
  } finally {
    clearTimeout(downloading);
  }
  const start = performance.now();
  installPythonSources(py, sources);
  performance.measure('Lite Python · SDK', { start });
  return py;
}

function startKernel(owner, files) {
  const ready = boot.then(() => {
    if (owner.stopped) throw Error(msg.kernel.stopped);
    return initializeKernel(owner, files);
  });
  boot = ready.catch(() => {});
  return ready;
}
async function initializeKernel(owner, files) {
  const emit = (type, value) => send(type, { ...value, session: owner.id, cell: owner.cell });
  const py = preparedPython ?? (await pythonBase(environment, (value) => emit('package', value)));
  preparedPython = null;
  if (owner.stopped) throw Error(msg.kernel.stopped);
  const start = performance.now();
  py.registerJsModule('metalbrew_bridge', { bridge: deviceBridge(owner) });
  py.registerJsModule('metalbrew_output', {
    preview(bytes, width, height, metadata) {
      const data = bytes.toJs();
      const mediaType = data[0] === 0xff ? 'image/jpeg' : 'image/png';
      if (owner === workspace) {
        emit('kernel', {
          kind: 'display_data',
          content: { data: { [mediaType]: toBase64(data) }, metadata: {} },
        });
        return;
      }
      const { instance, camera, crop, timestamp, tiles, resized } = JSON.parse(metadata);
      const observation = { instance, camera, crop, timestamp, tiles };
      const frame = { data, mediaType, width, height, resized, observation };
      send('preview', { session: owner.id, frame }, [data.buffer]);
    },
    publish(value) {
      const event = JSON.parse(value);
      if (owner.stopped && event.kind === 'error') return;
      emit('kernel', event);
    },
  });
  if (owner.interrupt) py.setInterruptBuffer(owner.interrupt);
  owner.refreshPackages = registerPackages(py, emit, owner === workspace);
  if (owner.target) {
    owner.robotRequest = py.runPython('from metalbrew_sdk.rua.device import request\nrequest');
    owner.py = py;
    return;
  }
  function stream(name) {
    const decoder = new TextDecoder();
    return {
      write(bytes) {
        emit('output', { name, text: decoder.decode(bytes, { stream: true }) });
        return bytes.length;
      },
    };
  }
  py.setStdout(stream('stdout'));
  py.setStderr(stream('stderr'));
  py.setStdin({ error: true });
  registerCad(
    py,
    (path, bytes) =>
      new Promise((resolve, reject) => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = ({ data }) => {
          port1.close();
          if (data.error) reject(Error(data.error));
          else resolve(data.text);
        };
        self.postMessage({ type: 'geometry', id: token, path, bytes, port: port2 }, [port2, bytes.buffer]);
      }),
    () => token,
  );
  // Install the browser views on the public SDK entry shared by scripts and IPython.
  py.runPython('import metalbrew\nfrom metalbrew_harness.workspace import RUA\nmetalbrew.RUA = RUA');
  py.FS.writeFile('/home/pyodide/metalbrew_script.py', scriptSource);
  const kernel = py.pyimport('metalbrew_script');
  const filesystem = createFilesystem(py);
  filesystem.mount(files);
  kernel.reset(physical);
  Object.assign(owner, { py, kernel, filesystem });
  performance.measure('Lite Python · workspace', { start });
  emit('package', {});
}
async function loadNotebook(owner) {
  const { py } = owner;
  const start = performance.now();
  await py.loadPackage(['pyodide-kernel', 'ipywidgets'], { messageCallback() {} });
  performance.measure('Lite Python · Notebook packages', { start });
  const imported = performance.now();
  py.FS.writeFile('/home/pyodide/metalbrew_kernel.py', kernelSource);
  const kernel = py.pyimport('metalbrew_kernel');
  performance.measure('Lite Python · IPython', { start: imported });
  kernel.adopt();
  owner.kernel.destroy();
  owner.kernel = kernel;
  owner.notebook = true;
}
async function cancelTasks({ kernel, py } = workspace) {
  if (!kernel) return;
  const context = py.toPy({});
  try {
    await py.runPythonAsync(
      `import asyncio
current = asyncio.current_task()
tasks = [task for task in asyncio.all_tasks() if task is not current and not task.done()]
for task in tasks:
    task.cancel()
if tasks:
    await asyncio.gather(*tasks, return_exceptions=True)
`,
      { globals: context },
    );
  } finally {
    context.destroy();
  }
}
async function endClient(owner) {
  owner.sensors?.forEach((stop) => stop());
  owner.sensors?.clear();
  owner.stopped = true;
  finishControl(owner);
  await owner.run;
  if (owner === workspace) return;
  if (owner.preparing) await Promise.allSettled([owner.preparing]);
  if (!clients.delete(owner.id)) return;
  if (owner.interrupt) owner.interrupt[0] = 0;
  await cancelTasks(owner);
  owner.robotRequest?.destroy();
  owner.kernel?.destroy();
}
async function execute(owner, message) {
  const { id: session, claimed, interrupt } = owner;
  const emit = (type, value) => send(type, { ...value, session, cell: owner.cell });
  owner.interrupted = false;
  owner.commandSent = false;
  owner.runningNotebook = message.notebook;
  owner.selected = message.selected ?? (physical ? realSelection : selected);
  owner.stopped = false;
  if (interrupt) interrupt[0] = 0;
  const fast = !physical && !!message.fast;
  if (fast) {
    accelerated = true;
    clock.stop();
  } else if (!physical && !owner.target) startClock();
  let success = true,
    reply;
  try {
    if (!owner.py) await (owner.preparing ?? startKernel(owner, message.files));
    if (owner.stopped) return;
    const { filesystem } = owner;
    if (message.rua !== undefined) {
      const result = await owner.robotRequest.callPromising(message.rua, owner.target);
      try {
        reply = result.toJs({ dict_converter: Object.fromEntries });
        if (reply.error) throw Error(reply.error);
      } finally {
        result.destroy();
      }
      return;
    }
    filesystem.sync(message.changes);
    if (
      !owner.notebook &&
      (message.notebook || message.cells.some((c) => owner.kernel.needs_notebook(c.source)))
    ) {
      emit('package', { name: 'Notebook' });
      await loadNotebook(owner);
      emit('package', {});
    }
    const { kernel } = owner;
    if (message.restart || fast) {
      await cancelTasks(owner);
      owner.cell = null;
      claimed.clear();
      kernel.reset(physical);
      finishControl(owner, true);
    }
    for (const item of message.cells) {
      if (owner.stopped) break;
      owner.cell = item.id;
      for (const [key, source] of claimed)
        if (source === item.id || !simulations.has(key)) claimed.delete(key);
      emit('cell', { state: 'running', count: kernel.execution_count() });
      const start = performance.now();
      try {
        success = await kernel.execute(item.source, item.id, 'cell-request-' + ++requestSerial);
      } finally {
        performance.clearMeasures('Lite Python · execute');
        performance.measure('Lite Python · execute', { start });
        owner.refreshPackages();
      }
      emit('cell', { state: owner.stopped ? 'stopped' : success ? 'done' : 'error' });
      if (!success) break;
    }
  } catch (error) {
    success = false;
    if (!owner.stopped) emit('output', { name: 'stderr', text: error.message });
    emit('cell', { state: owner.stopped ? 'stopped' : 'error' });
  } finally {
    if (fast) {
      accelerated = false;
      startClock();
    }
    // Close the per-call writer, keeping the workspace as the sole owner between cells.
    const retained = owner === workspace || !owner.stopped || owner.interrupted;
    if (owner === workspace) owner.taskId++;
    finishControl(owner, retained, (success && !owner.stopped) || owner.interrupted);
    snapshot();
    if (owner === workspace) {
      owner.selected = null;
      if (owner.stopped) {
        for (const message of pendingComms.splice(0)) send('comm-done', { request: message.request });
      } else drainComms();
    }
    try {
      const changes = !owner.stopped && message.rua === undefined && owner.filesystem?.collect();
      if (changes?.size) emit('files', { changes });
    } catch (error) {
      success = false;
      emit('output', { name: 'stderr', text: error.message });
    }
    if (message.rua) {
      if (!success || !reply) reply = { submitted: owner.commandSent };
      reply.ended = physical ? wallTime() : data.time;
    }
    emit('finished', { success, stopped: owner.stopped, mounted: !!owner.filesystem, reply });
    owner.cell = null;
  }
}
self.onmessage = async ({ data: message }) => {
  try {
    if (message.type === 'prepare' && !environment) {
      [mj, preparedPython] = await Promise.all([
        initMujoco(downloads),
        pythonBase({ packages: ['numpy'] }),
      ]);
      downloads.release(['mujoco']);
      preparedPython.pyimport('numpy').destroy();
      send('prepared');
      return;
    }
    if (message.type === 'load') {
      try {
        await initialize(message);
      } catch (error) {
        if (!message.environment.physics?.scripts.has('scene/scripts/physics.js')) throw error;
        throw Error('Scene with scene/scripts/physics.js · ' + (error.message || error));
      }
      return;
    }
    if (message.id !== token) return;
    const session = message.session ?? workspace.id;
    if (message.type === 'release-control') {
      const owner = clients.get(session);
      if (!owner) return;
      if (message.robot) {
        const slot = activeSlots().get(message.robot);
        if (slot?.client !== owner) return;
        if (owner !== workspace) (owner.released ??= new Set()).add(slot.id);
        sessions.interrupt(slot);
        await sessions.release(slot, owner);
      } else if (!owner.run) finishControl(owner);
      snapshot();
      return;
    }
    if (message.type === 'interrupt-rua') {
      const owner = clients.get(session);
      if (!owner?.target || !owner.run) return;
      owner.stopped = owner.interrupted = true;
      finishControl(owner, true, true);
      return;
    }
    if (message.type === 'rua-sensor') {
      const owner = clients.get(session);
      if (!owner?.target) return;
      const { key, spec } = message;
      const sensors = (owner.sensors ??= new Map());
      sensors.get(key)?.();
      sensors.delete(key);
      if (!spec) return;
      const slot = activeSlots().get(owner.target);
      const emit = (value) => {
        if (physical && spec.kind !== 'record') value.time = wallTime();
        send('rua-sample', { session, key, value, revision: message.revision });
      };
      if (!slot || (physical && slot.client && slot.client !== owner && spec.kind !== 'record'))
        return emit({ error: 'Sensor unavailable for this session' });
      if (spec.kind === 'record') {
        sensors.set(
          key,
          recordEffectors(spec.tools, transport(slot, owner), emit, physical ? null : effectorRecorders),
        );
        return;
      }
      sensors.set(key, sampleSensor(spec, transport(slot, owner), emit));
      return;
    }
    if (message.type === 'end-task') {
      const owner = clients.get(session);
      if (!owner || owner === workspace) return;
      await endClient(owner);
      snapshot();
      return;
    }
    if (message.type === 'control' && !physical && !sceneError) {
      const input = message.message;
      if (input.type === 'select-robot') {
        if (simulations.has(input.id) && selected !== input.id) {
          const previous = simulations.get(selected);
          if (previous) {
            previous.targets = undefined;
            sessions.teleop(previous, false);
          }
          teleopInputs.clear();
          teleopRequested = false;
          selected = input.id;
        }
        snapshot();
        return;
      }
      const focus = simulations.get(input.type === 'task-stop' ? input.robot ?? selected : selected);
      if (!focus) {
        application?.control(input);
        return;
      }
      const robot = focus.robot;
      if (input.type === 'monitor-joints') monitorJoints = input.value;
      else if (input.type === 'task-stop' || input.type === 'teleop') {
        const enable = input.type === 'teleop' && input.enabled && !!environment.teleop;
        if (enable && !sessions.teleop(focus, true)) {
          send('teleop-denied', { robot: selected });
          return;
        }
        teleopRequested = enable;
        focus.targets = undefined;
        if (teleopRequested) {
          focus.ik = requireIK(input.ik);
          void application.prepareTeleop(focus.ik).catch(() => {});
        } else {
          teleopInputs.clear();
          if (input.type === 'task-stop') sessions.idle(focus);
          else sessions.teleop(focus, false);
        }
      } else if (input.type === 'idle') {
        robot.idle(idleMotion);
      } else if (input.type === 'standby') robot.standby();
      else if (input.type === 'inputs') {
        if (teleopRequested && input.robot === selected)
          for (const value of input.inputs) teleopInputs.set(value.type + value.side, value);
        if (clock.active) snapshot(true);
        return;
      } else if (input.type === 'reset-motion' || input.type === 'open-hands') {
        if (!focus.client) sceneCommand(input);
      } else application?.control(input);
      snapshot();
      return;
    }
    if (message.type === 'lab') {
      try {
        const value = await lab(message.input, message.request);
        send('lab-result', { request: message.request, value });
      } catch (error) {
        send('lab-result', { request: message.request, error: error.message || String(error) });
      }
      return;
    }
    if (message.type === 'devices' && physical) {
      updateDevices(message.added, message.removed, message.selected);
      return;
    }
    if (message.type === 'camera-result') {
      finishCapture(message.request, message.error, message.frame);
      return;
    }
    if (message.type === 'comm') {
      pendingComms.push(message);
      if (!workspace.run) drainComms();
      return;
    }
    if (message.type === 'prepare-rua' || message.type === 'run') {
      if (sceneError) {
        send('finished', { session, success: false, reason: sceneError });
        return;
      }
      const prepare = message.type === 'prepare-rua';
      let owner = clients.get(session);
      if (
        owner?.run ||
        (!prepare && accelerated) ||
        (message.fast &&
          (executing() ||
            teleopRequested ||
            [...simulations.values()].some((slot) => slot.client && slot.client.id !== session)))
      ) {
        send('finished', { session, success: false, reason: msg.kernel.controlActive });
        return;
      }
      if (!owner) {
        owner = client(session, message.target ? 'rua' : 'agent', message.target);
        owner.interrupt = message.interrupt && new Uint8Array(message.interrupt);
        clients.set(session, owner);
      }
      if (prepare) {
        owner.preparing ??= startKernel(owner);
        return;
      }
      owner.run = Promise.resolve().then(() => execute(owner, message));
      try {
        await owner.run;
      } finally {
        owner.run = null;
      }
      return;
    }
    if (message.type === 'activate' && data) startClock();
    else if (message.type === 'suspend') suspend();
    else if (message.type === 'stop') {
      const owner = clients.get(session);
      if (!owner) return;
      owner.stopped = true;
      owner.interrupted = !!message.retain;
      finishControl(owner, owner === workspace || owner.interrupted);
      if (!owner.run) send('finished', { session, stopped: true });
    } else if (message.type === 'drag' && !physical && clock.active) drag?.set(message.value);
  } catch (error) {
    self.postMessage({ type: 'error', id: message.id, message: error.message || String(error) });
  }
};

function updateRemote(target, message) {
  if (devices.get(target.info.id)?.remote !== target) return;
  if (message.type === 'remote-result') {
    target.response(message);
    return;
  }
  if (message.type === 'remote-control') {
    target.controlEvent(message.event);
    if (message.event.event === 'standby') sessions.idle(devices.get(target.info.id));
    return;
  }
  if (message.type !== 'remote-state') return;
  target.receive(message.state);
}

function drainComms() {
  for (const message of pendingComms.splice(0)) {
    const cell = (workspace.cell = message.cell);
    try {
      workspace.kernel.receive(JSON.stringify(message.message), cell, message.request);
    } catch (error) {
      send('output', { cell, name: 'stderr', text: error.message });
    } finally {
      send('comm-done', { request: message.request });
      workspace.cell = null;
    }
  }
}
