import { bindModel } from './references.js';
import { createSceneWorld, resetObjects, stepWorld, updateStatus } from './world.js';
import { scriptSources, loadSceneModule } from '../workspace/modules.js';
import { createRobot } from './robot.js';
import { applicationMetadata } from './model.js';
import { loadIdle } from './idle.js';
import { msg } from '../locales/index.js';
import { wristCameraMounts } from './wrist-camera-mounts.js';
import { Projection } from './qp.js';
import { loadModels, initMujoco, simulationConfiguration } from './engine.js';
import { PhysicsClock } from './physics-clock.js';
import { defaultIK, ikSolvers, requireIK } from '../workspace/ik.js';
import { loadIK, KeyIKHands, PolicyIKHands } from './robot-inference.js';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { Downloads } from '../scenes/downloads.js';
import {
  ikResources,
  ikWeights,
  runtimeResources,
  sceneResources,
  scenePhysicsFiles,
  scenePhysicsGroups,
  resourceIdentity,
} from '../scenes/resources.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const ikInterval = 0.01;

class Collision {
  constructor(model, meta) {
    this.model = model;
    this.meta = meta;
    this.data = new mj.MjData(model);
    const option = model.opt;
    this.dt = option.timestep;
    option.disableflags &= ~mj.mjtDisableBit.mjDSBL_CONTACT.value;
    option.disableflags |= mj.mjtDisableBit.mjDSBL_MULTICCD.value;
    option.enableflags |= mj.mjtEnableBit.mjENBL_SPECULATIVE.value;
    option.delete();
    mj.mj_setConst(model, this.data);
    this.force = [0, 0, 0];
    this.torque = [0, 0, 0];
    this.point = [0, 0, 0];
    this.relative = new mj.DoubleBuffer(model.nv);
    this.segment = new mj.DoubleBuffer(6);
    this.seen = new Uint32Array(Math.ceil((model.ngeom * model.ngeom) / 32));
    const n = meta.driven_v.length;
    this.projection = new Projection(mj, n);
    this.offset = new Float64Array(n);
  }

  jacobian(contact, segment, distance) {
    const { model, data, force, torque, point, relative } = this;
    const bodies = model.geom_bodyid,
      welds = model.body_weldid;
    const a = bodies[contact.geom1],
      b = bodies[contact.geom2];
    const normal = contact.frame,
      pos = contact.pos;
    for (let i = 0; i < 3; i++) {
      force[i] = segment ? (segment[i + 3] - segment[i]) / distance : normal[i];
      point[i] = segment ? segment[i + 3] : pos[i];
    }
    relative.GetView().fill(0);
    if (welds[b]) mj.mj_applyFT(model, data, force, torque, point, b, relative);
    if (welds[a]) {
      for (let i = 0; i < 3; i++) {
        force[i] = -force[i];
        if (segment) point[i] = segment[i];
      }
      mj.mj_applyFT(model, data, force, torque, point, a, relative);
    }
    return relative.GetView();
  }

  detect() {
    const { model, data: query } = this;
    mj.mj_kinematics(model, query);
    mj.mj_comPos(model, query);
    mj.mj_comVel(model, query);
    mj.mj_collision(model, query);
  }

  constrain(data, velocity, position) {
    const { model, meta, data: query, dt, seen, projection } = this;
    const gain = meta.approach_gain;
    const clearance = meta.clearance;
    const n = velocity.length,
      qpos = data.qpos;
    if (
      !qpos.every(Number.isFinite) ||
      !data.qvel.every(Number.isFinite) ||
      !position.every(Number.isFinite) ||
      !velocity.every(Number.isFinite)
    )
      throw new Error(msg.physics.invalidConstraints);
    let moving = false;
    for (let i = 0; i < n; i++) {
      const limit = meta.speed[i];
      projection.lower[i] = Math.max(-limit, Math.min(meta.lower[i] - position[i], 0) / dt);
      projection.upper[i] = Math.min(limit, Math.max(meta.upper[i] - position[i], 0) / dt);
      velocity[i] = clamp(velocity[i], projection.lower[i], projection.upper[i]);
      if (velocity[i] !== 0) moving = true;
    }
    if (!moving) return velocity;
    const pose = query.qpos,
      speed = query.qvel,
      active = query.eq_active;
    pose.set(qpos.length === pose.length ? qpos : qpos.subarray(0, pose.length));
    speed.set(data.qvel.length === speed.length ? data.qvel : data.qvel.subarray(0, speed.length));
    active.set(
      data.eq_active.length === active.length ? data.eq_active : data.eq_active.subarray(0, active.length),
    );
    query.mocap_pos.set(data.mocap_pos);
    query.mocap_quat.set(data.mocap_quat);
    for (let i = 0; i < n; i++) {
      this.offset[i] = (position[i] - qpos[meta.driven_q[i]]) / dt;
      speed[meta.driven_v[i]] = velocity[i] + this.offset[i];
    }
    for (const [eq, followerQ, driverQ, followerV, driverV, , offset, scale] of meta.followers) {
      if (!active[eq]) continue;
      pose[followerQ] = offset + scale * pose[driverQ];
      speed[followerV] = scale * speed[driverV];
    }
    this.detect();
    if (!query.ncon) return velocity;
    projection.reserve(n + query.ncon);
    let feasible = true,
      count = n;
    seen.fill(0);
    const contacts = query.contact;
    try {
      for (let i = 0; i < query.ncon; i++) {
        const contact = contacts.get(i);
        try {
          const a = contact.geom1,
            b = contact.geom2;
          if (a < 0 || b < 0 || !(meta.robot[a] || meta.robot[b])) continue;
          const pair = Math.min(a, b) * model.ngeom + Math.max(a, b),
            bit = 1 << (pair & 31);
          if (seen[pair >>> 5] & bit) continue;
          seen[pair >>> 5] |= bit;
          let distance = contact.dist,
            segment;
          if (distance <= 1e-8 || distance >= contact.includemargin) {
            distance = mj.mj_geomDistance(model, query, contact.geom1, contact.geom2, 1e6, this.segment);
            if (Math.abs(distance) > 1e-8) segment = this.segment.GetView();
          }
          const full = this.jacobian(contact, segment, distance);
          for (const [eq, , , follower, driver, , , scale] of meta.followers) {
            if (active[eq]) full[driver] += scale * full[follower];
          }
          let norm = 0,
            offset = 0,
            projected = 0,
            minimum = 0;
          for (let j = 0; j < n; j++) {
            const value = full[meta.driven_v[j]];
            projection.matrix[count * n + j] = value;
            norm += value * value;
            offset += value * this.offset[j];
            projected += value * velocity[j];
            minimum += value * (value >= 0 ? projection.lower[j] : projection.upper[j]);
          }
          const gap = this.pairClearance?.(contact.geom1, contact.geom2) ?? clearance;
          const approach = Math.max(distance - gap, 0) * gain;
          const lower = Math.min(-approach - offset, 0);
          if (norm < 1e-16 || lower <= minimum) continue;
          projection.lower[count++] = lower;
          if (projected < lower) feasible = false;
        } finally {
          contact.delete();
        }
      }
    } finally {
      contacts.delete();
    }
    if (feasible) return velocity;
    return projection.solve(velocity, count) ?? velocity.fill(0);
  }

  dispose() {
    this.projection.dispose();
    this.relative.delete();
    this.segment.delete();
    this.data.delete();
    this.model.delete();
  }
}

const retainedResources = new Set();
let loadTask = Promise.resolve();
let initialization, engineReady;
let active;
let selected;
let token = 0;
let running = false;
let ikTask;
let ik;
const matrix = new Matrix4(),
  inverse = new Matrix4();
const p = new Vector3(),
  q = new Quaternion(),
  unit = new Vector3(1, 1, 1);
const downloads = new Downloads((file) => self.postMessage({ type: 'download', id: token, ...file }));
const progress = (step, status, id = token) => {
  if (id === token) self.postMessage({ type: 'progress', id, step, status });
};

function startEngine(prepared) {
  return (engineReady ??= Promise.resolve(prepared ?? initMujoco(downloads)).then((engine) => {
    self.mj = engine;
    return engine;
  }));
}

const solvers = { keyik: KeyIKHands, policyik: PolicyIKHands };

async function loadHands(engine, inference, mode = defaultIK) {
  const [mj, [bytes], session] = await Promise.all([engine, downloads.load(ikResources), inference]);
  const meta = downloads.json(ikResources[1]);
  const [model] = loadModels(mj, bytes, msg.physics.keyikFailed);
  downloads.release(ikResources);
  try {
    return new solvers[mode](mj, model, meta, session);
  } catch (error) {
    model.delete();
    throw error;
  }
}

async function initialize(id) {
  progress('ik', 'active', id);
  const session = loadIK(downloads, ikWeights[defaultIK], defaultIK);
  try {
    ik = await loadHands(startEngine(), session);
  } catch (error) {
    downloads.cancel();
    await session.then((value) => value.release(), () => {});
    throw error;
  } finally {
    downloads.release(runtimeResources);
  }
}

async function prepare(name, id, extension, groups, idle) {
  const bytes = downloads.bytes(`scenes/${name}/physics.mjb`),
    meta = downloads.json(`scenes/${name}/physics.json`);
  const [model, collisionModel] = loadModels(mj, bytes, msg.physics.loadFailed(name), 2);
  try {
    bindModel(mj, model, meta);
  } catch (error) {
    model.delete();
    collisionModel.delete();
    throw error;
  }
  const impedance = model.eq_solimp;
  for (const eq of meta.motion_eq) {
    impedance[eq * 5] = 0.9;
    impedance[eq * 5 + 1] = 0.95;
  }
  meta.simulation = simulationConfiguration(model);
  for (const [key, value] of Object.entries(meta.collision_masks)) collisionModel[key].set(value);
  delete meta.collision_masks;
  const runtime = {
    name,
    model,
    meta,
    data: new mj.MjData(model),
    collision: new Collision(collisionModel, meta.collision_meta),
    position: new Float64Array(meta.driven_q.length),
    velocity: new Float64Array(meta.driven_q.length),
    paused: false,
    rate: 1,
    targets: structuredClone(meta.targets),
    hands: structuredClone(meta.hand_commands),
    target: new Float64Array(meta.controlled_q.length),
    dirty: true,
    revision: 0,
    layout: 0,
    stable: Array(5).fill(NaN),
  };
  runtime.idle = idle;
  selected = runtime;
  bindSkins(runtime, meta);
  runtime.recording = import.meta.env.MODE === 'recorder';
  runtime.resources = Object.fromEntries(
    groups
      .flatMap((group) => group.resources)
      .filter((path) => path.endsWith('.json'))
      .map((path) => [path.split('/').at(-1).slice(0, -5), downloads.json(path)]),
  );
  runtime.extension = extension;
  await runtime.extension.initialize?.(runtime, downloads);
  reset(runtime, false, true);
  downloads.release(scenePhysicsFiles(name));
  return runtime;
}

function reset(runtime, objectsOnly = false, initial = false) {
  runtime.revision++;
  const { model, data, meta } = runtime;
  if (objectsOnly) {
    resetObjects(runtime);
  } else {
    runtime.tracking = false;
    runtime.bodyYaw = null;
    runtime.lastSolve = -Infinity;
    mj.mj_resetData(model, data);
    Object.entries(meta.initial).forEach(([key, value]) => data[key].set(value.flat()));
    runtime.targets = structuredClone(meta.targets);
    runtime.hands = structuredClone(meta.hand_commands);
    meta.controlled_q.forEach((index, i) => {
      runtime.target[i] = data.qpos[index];
    });
    runtime.dirty = false;
    if (runtime.idle) {
      runtime.robot = createRobot(applicationMetadata(mj, runtime), data);
      runtime.robot.initialize(runtime.idle, mj, runtime.model);
    }
    resetActuation(runtime);
  }
  runtime.extension.reset?.(runtime, objectsOnly, initial);
  mj.mj_forward(model, data);
  runtime.extension.resetAfter?.(runtime);
}

function resetMotion(runtime) {
  runtime.bodyYaw = null;
  runtime.lastSolve = -Infinity;
  runtime.revision++;
  const { model, data, meta } = runtime;
  data.qpos.set(meta.initial.qpos.slice(0, meta.object_q[0]));
  const count = meta.object_v[0];
  data.qvel.fill(0, 0, count);
  data.qacc.fill(0, 0, count);
  data.qacc_warmstart.fill(0, 0, count);
  runtime.targets = structuredClone(meta.targets);
  runtime.hands = structuredClone(meta.hand_commands);
  meta.controlled_q.forEach((index, i) => {
    runtime.target[i] = data.qpos[index];
  });
  runtime.dirty = false;
  resetActuation(runtime);
  mj.mj_forward(model, data);
  runtime.extension.resetMotion?.(runtime);
}

function applyMotionTargets({ model, meta, position }) {
  const equality = model.eq_data,
    rest = model.qpos0,
    stride = equality.length / model.neq;
  for (let i = 0; i < meta.motion_eq.length; i++)
    equality[meta.motion_eq[i] * stride] = position[i] - rest[meta.controlled_q[i]];
}

function resetActuation(runtime) {
  const { data, meta, position } = runtime;
  meta.driven_q.forEach((index, i) => {
    position[i] = data.qpos[index];
  });
  if (runtime.drive) {
    meta.motion_eq.forEach((eq) => {
      data.eq_active[eq] = 0;
    });
    const { actuator_gainprm: gain, actuator_biasprm: bias } = runtime.model;
    for (const a of meta.servo_a) gain[a * 10] = bias[a * 10 + 1] = bias[a * 10 + 2] = 0;
  } else {
    applyMotionTargets(runtime);
    applyServos(runtime);
  }
  meta.hand_a.forEach((actuators, side) =>
    actuators.forEach((a, i) => {
      data.ctrl[a] = data.qpos[meta.hand_q[side][i]];
    }),
  );
}

function applyServos({ model, data, meta, position }, velocity) {
  const feedforward = meta.servo_velocity_feedforward ?? 1;
  for (let i = 0; i < meta.servo_a.length; i++) {
    const a = meta.servo_a[i],
      speed = velocity ? velocity[i] * feedforward : 0;
    data.ctrl[a] =
      position[i] +
      (data.qfrc_bias[meta.driven_v[i]] - model.actuator_biasprm[a * 10 + 2] * speed) /
        model.actuator_gainprm[a * 10];
  }
}

function step(runtime, horizon = runtime.meta.dt) {
  const { data, model, meta } = runtime,
    dt = meta.dt;
  const { position: positions, target, hands } = runtime;
  let velocity = runtime.velocity,
    scale = horizon;
  for (let i = 0; i < target.length; i++) {
    velocity[i] = target[i] - positions[i];
    if (runtime !== active) scale = Math.max(scale, Math.abs(velocity[i]) / meta.collision_meta.speed[i]);
  }
  for (let i = 0; i < target.length; i++) velocity[i] /= scale;
  let offset = target.length;
  for (const hand of hands) {
    for (let i = 0; i < hand.length; i++, offset++)
      velocity[offset] = (hand[i] - positions[offset]) / horizon;
  }
  velocity = runtime.collision.constrain(data, velocity, positions);
  for (let i = 0; i < positions.length; i++) positions[i] += velocity[i] * dt;
  if (!runtime.drive) applyMotionTargets(runtime);
  if (runtime.drive) runtime.drive(positions, velocity);
  else applyServos(runtime, velocity);
  offset = meta.controlled_q.length;
  for (const actuators of meta.hand_a) {
    for (const a of actuators) data.ctrl[a] = positions[offset++];
  }
  stepWorld(mj, runtime);
}

function snapshot(runtime, id, type = 'snapshot', buffers, extra) {
  const { data, model, meta } = runtime;
  mj.mj_kinematics(model, data);
  const xpos = data.xpos,
    xquat = data.xquat;
  const poses =
    buffers?.poses ||
    new Float32Array(
      Math.max(model.nbody * 7, (meta.renderCount ?? 0) * 7, meta.render_initial?.length ?? 0),
    );
  if (!buffers && meta.render_initial) poses.set(meta.render_initial);
  for (let i = 0; i < model.nbody; i++) {
    const body = meta.render_bodies?.[i] ?? i;
    for (let j = 0; j < 3; j++) poses[body * 7 + j] = xpos[i * 3 + j];
    for (let j = 0; j < 4; j++) poses[body * 7 + j + 3] = xquat[i * 4 + j];
  }
  const extraStatus = runtime.extension.snapshot?.(runtime, poses, buffers, type) || {};
  const skins = runtime.skin.map((skin, index) => {
    const result = buffers?.skins[index] || new Float32Array(skin.size);
    result.fill(0);
    for (const bone of skin.bones) {
      const b = bone.body;
      matrix.compose(
        p.fromArray(xpos, b * 3),
        q.set(xquat[b * 4 + 1], xquat[b * 4 + 2], xquat[b * 4 + 3], xquat[b * 4]),
        unit,
      );
      bone.vertices.forEach((v, i) => {
        p.fromArray(bone.local, i * 3)
          .applyMatrix4(matrix)
          .multiplyScalar(bone.weights[i]);
        result[v * 3] += p.x;
        result[v * 3 + 1] += p.y;
        result[v * 3 + 2] += p.z;
      });
    }
    return result;
  });
  if (meta.flex) {
    const vertices = data.flexvert_xpos;
    let offset = 0;
    for (const count of meta.flex) {
      const result = buffers?.skins[skins.length] || new Float32Array(count * 3);
      result.set(vertices.subarray(offset, offset + result.length));
      skins.push(result);
      offset += result.length;
    }
  }
  const status = {
    robot: runtime.robot?.status(),
    ...runtime.robotStatus,
    time: data.time,
    contacts: data.ncon,
    ...extraStatus,
    paused: runtime.paused,
    rate: runtime.rate,
  };
  const qpos =
    import.meta.env.MODE === 'recorder' ? buffers?.qpos || new Float32Array(data.qpos.length) : null;
  if (qpos) qpos.set(data.qpos);
  updateStatus(runtime, status);
  const sceneRevision = runtime.extension.sceneRevision?.(status);
  const field = runtime.extension.field?.(runtime, buffers?.field) || null;
  const targets = runtime.targets;
  const transfer = [poses.buffer, ...(qpos ? [qpos.buffer] : []), ...skins.map((v) => v.buffer)];
  if (field) transfer.push(field.values.buffer);
  const metadata =
    type === 'loaded' ? { ...meta, wristCameras: wristCameraMounts(mj, model, meta) } : undefined;
  self.postMessage(
    {
      type,
      id,
      ticked: !!buffers,
      poses,
      qpos,
      skins,
      status,
      field,
      sceneRevision,
      targets,
      ...(metadata ? { metadata } : {}),
      ...extra,
    },
    transfer,
  );
}

function failPhysics(error) {
  running = false;
  clock.stop();
  self.postMessage({ type: 'error', id: token, message: msg.physics.stopped(error.message) });
}

const sessions = {};
function workspaceInference(mode) {
  const key = ikWeights[mode];
  return (sessions[mode] ??= loadIK(downloads, key, mode)
    .catch((error) => {
      delete sessions[mode];
      throw error;
    })
    .finally(() => downloads.release(['ort', key])));
}

const sdkIK = {};
let sdkQueue = Promise.resolve();
export function solveIK(engine, mode, path, angles, step) {
  const result = sdkQueue.then(() => solveWrists(engine, mode, path, angles, step));
  sdkQueue = result.then(
    () => {},
    () => {},
  );
  return result;
}

async function prepareIK(engine, mode) {
  if (sdkIK[mode]) return sdkIK[mode];
  const solver = await loadHands(engine, workspaceInference(mode), mode);
  const targets = Array.from({ length: 2 }, () => Array.from({ length: 3 }, () => new Float64Array(4)));
  const { model } = solver;
  const joints = Array.from({ length: model.njnt }, (_, j) => engine.mj_id2name(model, 3, j));
  return (sdkIK[mode] = { solver, joints, targets });
}

async function solveWrists(engine, mode, path, angles, step) {
  const { solver, joints, targets } = await prepareIK(engine, mode);
  const { model, meta } = solver;
  const q = joints.map((name) => angles[name]);
  if (!q.every(Number.isFinite)) throw Error(msg.physics.incompleteMap);
  const offset = model.body_pos.slice(meta.base * 3, meta.base * 3 + 3);
  const segments = path.length / 24;
  const frames = new Float64Array(segments * q.length);
  let cursor = 0;
  for (let segment = 1; segment <= segments; segment++) {
    for (const target of targets) {
      for (let i = 0; i < 3; i++) {
        const row = target[i];
        for (let k = 0; k < 4; k++) row[k] = path[cursor++];
        row[3] += offset[i];
      }
    }
    const frame = await solver.solve(targets, q, { planned: true });
    engine.mj_kinematics(model, solver.data);
    const { xpos, xmat } = solver.data;
    for (let side = 0; side < 2; side++) {
      const body = meta.wrists[side],
        target = targets[side];
      let distance = 0,
        trace = 0;
      for (let row = 0; row < 3; row++) {
        distance += (xpos[3 * body + row] - target[row][3]) ** 2;
        for (let k = 0; k < 3; k++) trace += xmat[9 * body + 3 * row + k] * target[row][k];
      }
      if (distance > 0.008 ** 2 || trace < 1 + 2 * Math.cos(0.06)) {
        const angle = Math.acos(clamp((trace - 1) / 2, -1, 1));
        const name = side ? 'right' : 'left';
        const error_m = Math.sqrt(distance);
        const err_deg = (angle * 180) / Math.PI;
        const delta = target.map((row, i) => ((xpos[3 * body + i] - row[3]) * 1000).toFixed(1));
        return {
          why: `${ikSolvers[mode]} ${name} wrist step ${segment}/${segments}: ${(error_m * 1000).toFixed(1)} mm, ${err_deg.toFixed(2)} deg, solved-target XYZ [${delta}] mm`,
          segment,
          segments,
          ik_error: { [name]: { error_m, err_deg } },
        };
      }
    }
    const start = (segment - 1) * q.length;
    frames.set(frame, start);
    for (let j = 0; j < q.length; j++) q[j] = frame[j];
    const pause = step();
    if (pause) await pause;
  }
  return { joints, frames };
}

function solveTargets() {
  if (active?.robot && active.robot.state !== 'RUN') return;
  if (ikTask || !running || !active || active.paused || (active.drive && !active.tracking) || !active.dirty)
    return;
  const current = active,
    id = token,
    revision = current.revision;
  if (current.data.time + 1e-9 < current.lastSolve + ikInterval) return;
  const isCurrent = () => current === active && id === token && running && revision === current.revision;
  const { targets, target, bodyYaw } = current;
  current.lastSolve = current.data.time;
  current.dirty = false;
  ikTask = ik
    .solve(targets, target, { yaw: bodyYaw })
    .then((result) => {
      if (isCurrent()) {
        current.dirty ||= result.some((q, i) => Math.abs(q - target[i]) > 1e-4);
        target.set(result);
      }
    })
    .catch((error) => {
      if (isCurrent()) failPhysics(error);
    })
    .finally(() => {
      ikTask = null;
    });
}

const clock = new PhysicsClock({
  interval: () => ikInterval,
  catchUp: () => active.extension.catchUp === true,
  timestep: () => active.meta.dt,
  step() {
    const pose = active.robot?.update();
    if (pose) {
      active.target.set(pose.position);
      active.meta.hand_a.forEach((ids, side) =>
        ids.forEach((a, i) => {
          active.hands[side][i] = active.data.ctrl[a];
        }),
      );
    }
    step(active);
  },
  afterSteps(elapsed) {
    const current = active;
    if (current.extension.afterSteps) {
      mj.mj_kinematics(current.model, current.data);
      current.extension.afterSteps(current);
    }
    if (current.extension.control?.(current, elapsed)) current.dirty = true;
    const now = performance.now();
    if (now - current.rateTime >= 250) {
      current.rate = (current.data.time - current.rateSimulation) / ((now - current.rateTime) / 1000);
      current.rateTime = now;
      current.rateSimulation = current.data.time;
    }
    solveTargets();
  },
  error: failPhysics,
});

function startClock() {
  if (!running || !active || active.paused) return;
  active.rate = 1;
  active.rateTime = performance.now();
  active.rateSimulation = active.data.time;
  clock.start();
  solveTargets();
}

function releaseScene() {
  if (!selected) return;
  selected.extension?.dispose?.(selected);
  selected.collision.dispose();
  selected.data.delete();
  selected.model.delete();
  selected = null;
}

export async function handlePhysicsMessage({ data: message }) {
  if (message.type === 'load' || message.type === 'stop') {
    const id = message.id;
    token = id;
    running = false;
    active = null;
    clock.stop();
    downloads.cancel();
    loadTask = loadTask.then(async () => {
      await ikTask;
      const sceneId = message.sceneId ?? message.name ?? '';
      const resources = message.type === 'load' ? sceneResources(message.name, sceneId) : [];
      const environment = sceneId + resourceIdentity(resources);
      const groups = message.type === 'load' ? scenePhysicsGroups(message.name, sceneId) : [];
      let runtime;
      try {
        if (message.type === 'load' && id === token && selected?.environment === environment) {
          const runtime = selected;
          runtime.name = message.name;
          reset(runtime, false, true);
          for (const key of resources) {
            const file = downloads.files.get(key);
            if (file) downloads.report({ ...file.status, cached: true });
          }
          progress('simulation', 'done', id);
          progress('ik', 'done', id);
          for (const group of groups) progress(group.id, 'done', id);
          progress('ready', 'active', id);
          snapshot(runtime, id, 'loaded');
          return;
        }
        releaseScene();
        if (message.type === 'stop' || id !== token) return;
        const keys = resources.filter((key) => {
          if ((runtimeResources.includes(key) && initialization) || retainedResources.has(key)) {
            const file = downloads.files.get(key);
            if (file) downloads.report({ ...file.status, cached: true });
            return false;
          }
          return true;
        });
        const sceneTask = downloads.load(scenePhysicsFiles(message.name));
        const idle = loadIdle();
        const module = loadSceneModule(scriptSources(sceneId), 'physics');
        const extensionTasks = groups.map(async (group) => {
          const [extension] = await Promise.all([
            module,
            downloads.load(group.resources.filter((key) => keys.includes(key))),
          ]);
          progress(group.id, 'active', id);
          await extension.preload?.(downloads);
          for (const key of group.retained) retainedResources.add(key);
        });
        initialization ??= initialize(id).catch((error) => {
          initialization = undefined;
          throw error;
        });
        const prepareTask = (async () => {
          const [extension] = await Promise.all([module, sceneTask, ...extensionTasks, engineReady, idle]);
          if (id !== token) return;
          progress('simulation', 'active', id);
          runtime = await prepare(message.name, id, extension, groups, await idle);
          progress('simulation', 'done', id);
          for (const group of groups) progress(group.id, 'done', id);
        })();
        const results = await Promise.allSettled(
          [
            initialization.then(() => progress('ik', 'done', id)),
            prepareTask,
            sceneTask,
            ...extensionTasks,
          ].map((task) =>
            task.catch((error) => {
              downloads.cancel();
              throw error;
            }),
          ),
        );
        const failed = results.find((result) => result.status === 'rejected');
        if (failed) throw failed.reason;
        if (id !== token) {
          releaseScene();
          downloads.release(keys);
          return;
        }
        runtime.environment = environment;
        progress('ready', 'active', id);
        ik.model.body_pos.set(runtime.meta.ik_body_pos.flat());
        snapshot(runtime, id, 'loaded');
      } catch (error) {
        releaseScene();
        if (id === token) self.postMessage({ type: 'error', id, message: error.message || String(error) });
      }
    });
    return;
  }
  if (message.id !== token || !selected) return;
  const current = selected;
  if (message.type === 'suspend') {
    running = false;
    clock.stop();
    await ikTask;
    if (message.id === token && selected === current) snapshot(current, token, 'suspended');
    return;
  }
  if (message.type === 'activate') {
    active = selected;
    running = true;
    startClock();
  } else if (message.type === 'tick') {
    if (running) snapshot(current, token, 'snapshot', message);
    return;
  } else if (message.type === 'reset') {
    reset(current, message.objectsOnly);
    clock.stop();
    startClock();
  } else if (message.type === 'reset-motion') {
    resetMotion(current);
    clock.stop();
    startClock();
  } else if (!applyInput(current, message) && current.extension.message?.(current, message)) {
    snapshot(current, token, message.type);
    return;
  }
  if (!running || current.paused) snapshot(current, token);
}

function applyInput(current, message) {
  if (message.type === 'inputs') {
    for (const input of message.inputs) {
      if (input.type === 'target') {
        current.targets[input.side] = input.pose;
        current.bodyYaw = input.yaw;
        current.dirty = true;
      } else if (input.type === 'hands') current.hands[input.side] = input.values;
      else current.extension.input?.(current, input);
    }
    solveTargets();
    return true;
  }
  return false;
}

export async function createMotionBackend(name, id) {
  token = id;
  const groups = scenePhysicsGroups(name);
  const keys = [
    ...scenePhysicsFiles(name),
    ...groups.flatMap(({ resources }) => resources.filter((key) => !retainedResources.has(key))),
  ];
  await Promise.all([startEngine(), downloads.load(keys)]);
  const extension = await loadSceneModule(scriptSources(name), 'physics');
  const runtime = await prepare(name, id, extension, groups);
  progress('simulation', 'done', id);
  return {
    runtime,
    mj: self.mj,
    createValidationState() {
      const { model, meta, collision, position, velocity, target } = runtime;
      return {
        model,
        meta,
        collision,
        data: new mj.MjData(model),
        position: position.slice(),
        velocity: velocity.slice(),
        target: target.slice(),
        extension: {},
        revision: 0,
      };
    },
    restoreMotionTargets() {
      applyMotionTargets(runtime);
    },
    step(state = runtime) {
      step(state);
    },
    reset(state = runtime) {
      reset(state);
    },
    snapshot(id, extra) {
      snapshot(runtime, id, 'snapshot', undefined, extra);
    },
  };
}

function bindSkins(runtime, meta) {
  runtime.skin = meta.skin.map((skin) => ({
    size: skin.vertices.length * 3,
    bones: skin.bones.map(({ body, vertices, weights, position, quaternion }) => {
      inverse
        .compose(
          p.fromArray(position),
          q.set(quaternion[1], quaternion[2], quaternion[3], quaternion[0]),
          unit,
        )
        .invert();
      const local = new Float32Array(vertices.length * 3);
      vertices.forEach((index, i) =>
        p
          .fromArray(skin.vertices[index])
          .applyMatrix4(inverse)
          .toArray(local, i * 3),
      );
      return { body, vertices, weights, local };
    }),
  }));
  delete meta.skin;
}

export async function workspaceEngine(id, environment, prepared) {
  token = id;
  const engine = startEngine(prepared);
  if (environment.teleop) progress('ik', 'active', id);
  const [hands] = await Promise.all([
    environment.teleop ? loadHands(engine) : engine,
    environment.engines?.includes('Jolt') &&
      downloads.load(['jolt']).then(() => progress('particles', 'done', id)),
  ]);
  if (environment.teleop) {
    ik = hands;
    progress('ik', 'done', id);
  }
  return self.mj;
}

export async function createWorld(environment, model, data, instances, extension) {
  const { teleop } = environment;
  const world = await createSceneWorld(
    mj,
    downloads,
    environment,
    model,
    data,
    instances,
    extension,
    bindSkins,
  );
  const tracking = { [defaultIK]: ik };
  const { runtime } = world;
  const { meta } = runtime;
  if (teleop) {
    ik.model.body_pos.set(meta.ik_body_pos.flat());
    const base = ik.meta.base * 3;
    meta.ikOrigin = Array.from(ik.model.body_pos.subarray(base, base + 3));
  }
  return {
    ...world,
    snapshot(id, extra) {
      snapshot(runtime, id, 'snapshot', undefined, extra);
    },
    prepareTeleop: workspaceInference,
    async solveTeleop(targets, joints, yaw, mode) {
      requireIK(mode);
      if (!teleop) throw Error(msg.physics.noTools);
      const solver = tracking[mode] ??= new solvers[mode](mj, ik.model, ik.meta);
      solver.session ??= await workspaceInference(mode);
      return Array.from(await solver.solve(targets, joints, { yaw }));
    },
  };
}
