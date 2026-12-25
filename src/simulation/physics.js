import { bindModel } from './references.js';
import { createSceneWorld, stepWorld, updateStatus } from './world.js';
import { scriptSources, loadSceneModule } from '../workspace/modules.js';
import { createRobot } from './robot.js';
import { applicationMetadata } from './model.js';
import { loadIdle } from './idle.js';
import { msg } from '../locales/index.js';
import { loadSuperSonicLite, SuperSonicLite } from './supersonic-lite.js';
import { wristCameraMounts } from './wrist-camera-mounts.js';
import { initQP } from './qp.js';
import { loadModels, initMujoco, simulationConfiguration } from './engine.js';
import { PhysicsClock } from './physics-clock.js';
import { loadKeyIK, KeyIKHands } from './robot-inference.js';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { Downloads } from '../scenes/downloads.js';
import {
  ikResources,
  keyikWeights,
  runtimeResources,
  sceneResources,
  scenePhysicsFiles,
  scenePhysicsGroups,
  resourceIdentity,
} from '../scenes/resources.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const keyikInterval = 0.01;

class Kinematics {
  constructor(model, meta, session, qp) {
    this.model = model;
    this.meta = meta;
    this.qp = qp;
    this.data = new mj.MjData(model);
    this.jp = new mj.DoubleBuffer(3 * model.nv);
    this.jr = new mj.DoubleBuffer(3 * model.nv);
    this.quat = new mj.DoubleBuffer(4);
    this.targetRotation = Array(9).fill(0);
    const n = meta.joints.length;
    this.identity = new Float64Array(n * n);
    for (let i = 0; i < n; i++) this.identity[i * n + i] = 1;
    this.sense = new Int32Array(n);
    this.H = new Float64Array(n * n);
    this.f = new Float64Array(n);
    this.row = new Float64Array(n);
    this.upper = new Float64Array(n);
    this.lower = new Float64Array(n);
    this.keyik = session ? new KeyIKHands(mj, this, session) : null;
    this.ptr = [6, 36, 7, 7].map((n) => qp.mod._malloc(n * 8));
  }
  setTargetRotation(target) {
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) this.targetRotation[i * 3 + j] = target[i][j];
    mj.mju_mat2Quat(this.quat, this.targetRotation);
  }
  setJoints(joints) {
    const { data, meta } = this;
    data.qpos.set(joints);
    for (const j of meta.joints) data.qpos[j] = clamp(data.qpos[j], meta.lower[j], meta.upper[j]);
  }
  update() {
    mj.mj_kinematics(this.model, this.data);
    mj.mj_comPos(this.model, this.data);
  }
  objective(targets, initial, radius, movable) {
    const { meta, model, data, H, f, row, upper, lower, ptr } = this;
    const n = meta.joints.length, nv = model.nv, mod = this.qp.mod;
    H.fill(0);
    f.fill(0);
    let cost = 0, positionError = 0, rotationError = 0;
    for (let side = 0; side < 2; side++) {
      const body = meta.wrists[side], target = targets[side];
      this.setTargetRotation(target);
      const heap = mod.HEAPF64, goal = ptr[2] / 8, current = ptr[3] / 8;
      heap.set(this.quat.GetView(), goal);
      heap.set(data.xquat.subarray(body * 4, body * 4 + 4), current);
      let distance = 0;
      for (let k = 0; k < 3; k++) {
        const p = heap[current + 4 + k] = data.xpos[body * 3 + k];
        heap[goal + 4 + k] = target[k][3];
        distance += (target[k][3] - p) ** 2;
      }
      positionError = Math.max(positionError, Math.sqrt(distance));
      mod._frame_terms(...ptr);
      mj.mj_jacBody(model, data, this.jp, this.jr, body);
      const jp = this.jp.GetView(), jr = this.jr.GetView(), error = ptr[0] / 8;
      rotationError = Math.max(rotationError, Math.hypot(heap[error + 3], heap[error + 4], heap[error + 5]));
      for (let r = 0; r < 6; r++) {
        const weight = meta.task_weights[side * 6 + r], e = heap[error + r] * weight;
        const map = ptr[1] / 8 + r * 6;
        cost += e * e;
        for (let i = 0; i < n; i++) {
          let value = 0;
          for (let k = 0; k < 3; k++) {
            const j = k * nv + meta.dofs[i];
            value += heap[map + k] * jp[j] + heap[map + k + 3] * jr[j];
          }
          row[i] = value * weight;
          f[i] += row[i] * e;
          for (let j = 0; j <= i; j++) H[i * n + j] += row[i] * row[j];
        }
      }
    }
    const damping = 1e-5 + 1e-3 * cost, continuity = 1e-8;
    for (let i = 0; i < n; i++) {
      const j = meta.joints[i],
        change = data.qpos[j] - initial[j];
      for (let k = 0; k < i; k++) H[k * n + i] = H[i * n + k];
      H[i * n + i] += damping * (this.inertia?.[i] ?? 1) + continuity;
      f[i] += continuity * change;
      cost += continuity * change * change;
      const enabled = !movable || movable.has(j);
      upper[i] = enabled ? Math.min(0.15, meta.upper[j] - data.qpos[j], initial[j] + radius - data.qpos[j]) : 0;
      lower[i] = enabled ? Math.max(-0.15, meta.lower[j] - data.qpos[j], initial[j] - radius - data.qpos[j]) : 0;
    }
    return { cost, positionError, rotationError };
  }
  solveDaqp(targets, joints, precision = false, radius = Infinity, movable) {
    this.setJoints(joints);
    this.update();
    const initial = this.data.qpos.slice(),
      tolerance = precision ? 1e-5 : 1e-4;
    let terms = this.objective(targets, initial, radius, movable),
      improved = false,
      stalled = false;
    const converged = () => terms.positionError < tolerance && terms.rotationError < tolerance * 5;
    for (let iteration = 0; iteration < (precision ? 32 : 16) && !converged(); iteration++) {
      const { H, f, upper, lower } = this,
        position = this.data.qpos.slice();
      const correction = this.qp.solve(H, f, this.identity, upper, lower, this.sense, msg.physics.ik);
      let accepted = false,
        scale = 1;
      for (let backtrack = 0; backtrack < 8; backtrack++, scale *= 0.5) {
        this.meta.joints.forEach((j, i) => {
          this.data.qpos[j] = clamp(
            position[j] + scale * correction[i],
            this.meta.lower[j],
            this.meta.upper[j],
          );
        });
        this.update();
        const trial = this.objective(targets, initial, radius, movable);
        if (trial.cost < terms.cost - 1e-14) {
          terms = trial;
          accepted = true;
          improved = true;
          break;
        }
      }
      if (!accepted) {
        this.data.qpos.set(position);
        this.update();
        stalled = true;
        break;
      }
      if (correction.every((v) => Math.abs(v * scale) < 1e-6)) {
        stalled = true;
        break;
      }
    }
    const bounded = this.meta.joints.some((j) => Math.abs(this.data.qpos[j] - initial[j]) >= radius - 1e-6);
    if (precision && radius === Infinity && (terms.positionError > 0.008 || terms.rotationError > 0.06))
      throw Error(msg.physics.ik);
    this.needsRefinement = improved && (!stalled || bounded) && !converged();
    return this.data.qpos;
  }
}

class Collision {
  constructor(model, meta, qp) {
    this.model = model;
    this.meta = meta;
    this.qp = qp;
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
    this.identity = new Float64Array(n * n);
    for (let i = 0; i < n; i++) this.identity[i * n + i] = 1;
    this.linear = new Float64Array(n);
    this.offset = new Float64Array(n);
    this.allocate(n + 64);
  }

  allocate(capacity) {
    const n = this.linear.length;
    this.matrix = new Float64Array(capacity * n);
    this.matrix.set(this.identity);
    const lower = new Float64Array(capacity),
      upper = new Float64Array(capacity).fill(Infinity);
    if (this.lower) {
      lower.set(this.lower.subarray(0, n));
      upper.set(this.upper.subarray(0, n));
    }
    this.lower = lower;
    this.upper = upper;
    this.sense = new Int32Array(capacity);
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

  constrain(data, velocity, position, torqueControl) {
    const { model, meta, data: query, dt, seen } = this;
    const gain = torqueControl ? 5 : meta.approach_gain;
    const clearance = meta.clearance + (torqueControl ? 0.003 : 0);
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
      this.lower[i] = Math.max(-limit, Math.min(meta.lower[i] - position[i], 0) / dt);
      this.upper[i] = Math.min(limit, Math.max(meta.upper[i] - position[i], 0) / dt);
      velocity[i] = clamp(velocity[i], this.lower[i], this.upper[i]);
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
    const required = n + query.ncon;
    if (required > this.lower.length) this.allocate(Math.max(required, this.lower.length * 2));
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
            this.matrix[count * n + j] = value;
            norm += value * value;
            offset += value * this.offset[j];
            projected += value * velocity[j];
            minimum += value * (value >= 0 ? this.lower[j] : this.upper[j]);
          }
          const gap = this.pairClearance?.(contact.geom1, contact.geom2) ?? clearance;
          const approach = Math.max(distance - gap, 0) * gain;
          const lower = Math.min(-approach - offset, 0);
          if (norm < 1e-16 || lower <= minimum) continue;
          this.lower[count++] = lower;
          if (projected < lower) feasible = false;
        } finally {
          contact.delete();
        }
      }
    } finally {
      contacts.delete();
    }
    if (feasible) return velocity;
    for (let i = 0; i < n; i++) this.linear[i] = -velocity[i];
    return this.qp.solve(
      this.identity,
      this.linear,
      this.matrix.subarray(0, count * n),
      this.upper.subarray(0, count),
      this.lower.subarray(0, count),
      this.sense.subarray(0, count),
      msg.physics.avoidance,
    );
  }

  dispose() {
    this.relative.delete();
    this.segment.delete();
    this.data.delete();
    this.model.delete();
  }
}

const retainedResources = new Set();
let loadTask = Promise.resolve();
let initialization, engineReady, solverReady;
let active;
let selected;
let token = 0;
let running = false;
let ikTask;
let requestedBackend = 'KeyIK';
let qp, ik;
const matrix = new Matrix4(),
  inverse = new Matrix4();
const p = new Vector3(),
  q = new Quaternion(),
  unit = new Vector3(1, 1, 1);
const downloads = new Downloads((file) => self.postMessage({ type: 'download', id: token, ...file }));
const progress = (step, status, id = token) => {
  if (id === token) self.postMessage({ type: 'progress', id, step, status });
};

async function initialize(id, solver = 'KeyIK') {
  engineReady ??= initMujoco(downloads).then((engine) => {
    self.mj = engine;
  });
  solverReady ??= initQP(downloads).then((solver) => {
    qp = solver;
    return solver;
  });
  if (!solver) {
    await Promise.all([engineReady, solverReady]);
    return;
  }
  progress('ik', 'active', id);
  const sessionTask = solver === 'KeyIK' ? loadKeyIK(downloads, keyikWeights) : Promise.resolve(null);
  const modelTask = Promise.all([engineReady, downloads.load(ikResources)]).then(([, [bytes]]) => {
    const meta = downloads.json(ikResources[1]);
    const [model] = loadModels(mj, bytes, msg.physics.keyikFailed);
    return { model, meta };
  });
  const tasks = [solverReady, sessionTask, modelTask];
  const results = await Promise.allSettled(
    tasks.map((task) =>
      task.catch((error) => {
        downloads.cancel();
        throw error;
      }),
    ),
  );
  downloads.release(runtimeResources);
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) {
    if (results[1].status === 'fulfilled') await results[1].value?.release();
    if (results[2].status === 'fulfilled') results[2].value.model.delete();
    throw failed.reason;
  }
  const { model, meta } = results[2].value;
  ik = new Kinematics(model, meta, results[1].value, qp);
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
  meta.simulation = simulationConfiguration(mj, model);
  for (const [key, value] of Object.entries(meta.collision_masks)) collisionModel[key].set(value);
  delete meta.collision_masks;
  const runtime = {
    name,
    model,
    meta,
    data: new mj.MjData(model),
    collision: new Collision(collisionModel, meta.collision_meta, qp),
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

function resetSuperSonic(runtime) {
  const solver = runtime.superSonic;
  runtime.superSonic = undefined;
  setSuperSonicActuation(runtime, false);
  if (solver) void Promise.resolve(ikTask).then(() => solver.dispose());
}

function setSuperSonicActuation(runtime, enabled) {
  const { model, data, meta, superSonicServos } = runtime;
  if (enabled === !!superSonicServos) return;
  if (!runtime.drive)
    meta.motion_eq.forEach((eq) => {
      data.eq_active[eq] = enabled ? 0 : model.eq_active0[eq];
    });
  if (enabled) {
    runtime.superSonicServos = meta.servo_a.map((a) => [
      model.actuator_gainprm[a * 10],
      model.actuator_biasprm[a * 10 + 1],
      model.actuator_biasprm[a * 10 + 2],
    ]);
    meta.servo_a.forEach((a) => {
      model.actuator_gainprm[a * 10] =
        model.actuator_biasprm[a * 10 + 1] =
        model.actuator_biasprm[a * 10 + 2] =
          0;
    });
    return;
  }
  meta.servo_a.forEach((a, i) => {
    [model.actuator_gainprm[a * 10], model.actuator_biasprm[a * 10 + 1], model.actuator_biasprm[a * 10 + 2]] =
      superSonicServos[i];
  });
  runtime.superSonicServos = undefined;
  meta.controlled_q.forEach((q, i) => {
    runtime.target[i] = data.qpos[q];
    data.qfrc_applied[meta.driven_v[i]] = 0;
  });
  resetActuation(runtime);
}

function reset(runtime, objectsOnly = false, initial = false) {
  runtime.revision++;
  const { model, data, meta } = runtime;
  if (objectsOnly) {
    meta.object_q.forEach((index) => {
      data.qpos[index] = meta.initial.qpos[index];
    });
    meta.object_v.forEach((index) => {
      data.qvel[index] = 0;
    });
  } else {
    runtime.tracking = false;
    runtime.bodyYaw = null;
    resetSuperSonic(runtime);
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
  resetSuperSonic(runtime);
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
  const { position: positions, target, hands, superSonicServos: sonic } = runtime;
  let velocity = runtime.velocity,
    scale = horizon;
  const coordinated = runtime !== active || requestedBackend !== 'KeyIK';
  for (let i = 0; i < target.length; i++) {
    if (sonic) {
      positions[i] = data.qpos[meta.controlled_q[i]];
      const { kp, kd } = runtime.superSonicActuators[i],
        limit = meta.collision_meta.speed[i] * 0.5;
      velocity[i] = clamp(
        (kp * (target[i] - positions[i]) - data.qfrc_bias[meta.driven_v[i]]) / kd,
        -limit,
        limit,
      );
    } else {
      velocity[i] = target[i] - positions[i];
      if (coordinated) scale = Math.max(scale, Math.abs(velocity[i]) / meta.collision_meta.speed[i]);
    }
  }
  if (!sonic) for (let i = 0; i < target.length; i++) velocity[i] /= scale;
  let offset = target.length;
  for (const hand of hands) {
    for (let i = 0; i < hand.length; i++, offset++)
      velocity[offset] = (hand[i] - positions[offset]) / horizon;
  }
  velocity = runtime.collision.constrain(data, velocity, positions, sonic);
  for (let i = 0; i < positions.length; i++) positions[i] += velocity[i] * dt;
  if (!runtime.drive) applyMotionTargets(runtime);
  if (runtime.drive && !sonic) runtime.drive(positions, velocity);
  else if (sonic) {
    runtime.superSonicActuators.forEach(({ kd, force }, i) => {
      const dof = meta.driven_v[i];
      const torque = data.qfrc_bias[dof] + kd * (velocity[i] - data.qvel[dof]);
      data.qfrc_applied[dof] = clamp(torque, force[0], force[1]);
    });
  } else applyServos(runtime, velocity);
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
    backend: requestedBackend,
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

let superSonicAsset;
function prepareSuperSonic() {
  superSonicAsset ??= loadSuperSonicLite(downloads).catch((error) => {
    superSonicAsset = undefined;
    throw error;
  });
  return superSonicAsset;
}

let sdkIK,
  sdkQueue = Promise.resolve();
export function solveKeyIK(engine, path, angles, step) {
  const result = sdkQueue.then(() => solveWrists(engine, path, angles, step));
  sdkQueue = result.then(
    () => {},
    () => {},
  );
  return result;
}

function prepareKeyIK(engine) {
  self.mj ??= engine;
  return sdkIK ??= (async () => {
    const [session, [bytes], solver] = await Promise.all([
      ik?.keyik?.session ?? loadKeyIK(downloads, keyikWeights),
      downloads.load(ikResources),
      qp ?? initQP(downloads),
    ]);
    const [model] = loadModels(engine, bytes, msg.physics.keyikFailed);
    const solverIK = new Kinematics(model, downloads.json(ikResources[1]), session, solver);
    solverIK.inertia = solverIK.meta.dofs.map((i) => model.dof_M0[i]);
    downloads.release(ikResources);
    const joints = Array.from({ length: model.njnt }, (_, j) => engine.mj_id2name(model, 3, j));
    return { solver: solverIK, joints };
  })();
}

async function solveWrists(engine, path, angles, step) {
  const { solver, joints } = await prepareKeyIK(engine);
  const { model, meta } = solver;
  const q = joints.map((name) => angles[name]);
  if (!q.every(Number.isFinite)) throw Error(msg.physics.incompleteMap);
  const offset = model.body_pos.subarray(meta.base * 3, meta.base * 3 + 3);
  for (const targets of path)
    for (const target of targets)
      for (let i = 0; i < 3; i++) target[i][3] += offset[i];
  const goal = path.at(-1);
  solver.setJoints(q);
  solver.update();
  const { positionError, rotationError } = solver.objective(goal, q, Infinity);
  const weight = Math.min(1, Math.hypot(positionError / Math.min(...meta.reach), rotationError));
  const end = await solver.keyik.solve(goal, q);
  const seed = end.map((value, i) => q[i] + weight * (value - q[i]) / path.length);
  for (const [j, sign] of meta.roll) {
    const outward = sign * (end[j] - q[j]);
    if (outward > 0) seed[j] = q[j] + sign * Math.min(weight, outward) / path.length;
  }
  const frames = [];
  let previous = q;
  for (const targets of path) {
    const frame = Array.from(solver.solveDaqp(targets, seed, true));
    for (let i = 0; i < frame.length; i++) seed[i] = 2 * frame[i] - previous[i];
    frames.push(frame);
    previous = frame;
    const pause = step();
    if (pause) await pause;
  }
  return { joints, frames };
}

export async function solvePolicy(slot, wrists, feedback, reference) {
  const asset = await prepareSuperSonic();
  if (!slot.policy) {
    const slots = asset.config.joints.map((name) => {
      const index = slot.meta.joints.indexOf(name);
      return { q: index, v: index };
    });
    slot.policy = new SuperSonicLite(asset, slots);
  }
  if (reference) {
    const quaternion = ([w, x, y, z]) => new Quaternion(x, y, z, w);
    const inverse = quaternion(reference.base).invert();
    const local = (point) =>
      new Vector3(...point).sub(new Vector3(...reference.origin)).applyQuaternion(inverse);
    const head = quaternion(reference.rotation).premultiply(inverse);
    feedback.head = [...local(reference.head).toArray(), head.w, head.x, head.y, head.z];
    for (const [side, wrist] of wrists.entries()) {
      const anchor = local(reference.shoulders[side]);
      const delta = new Vector3().fromArray(wrist).sub(anchor);
      delta.clampLength(0, asset.config.reach[side]).add(anchor).toArray(wrist);
    }
    slot.policy.started = false;
    slot.policy.action.fill(0);
    slot.policy.rotation.fill(0);
  }
  const result = await slot.policy.solve(feedback, wrists, [0, 0, 0]);
  return Object.fromEntries(asset.config.joints.map((name, i) => [name, result[i]]));
}

async function solveSuperSonic(runtime, targets, isCurrent) {
  const asset = await prepareSuperSonic();
  if (!isCurrent()) return null;
  if (!runtime.superSonic) {
    const slots = asset.config.joints.map((name) => {
      const j = mj.mj_name2id(runtime.model, mj.mjtObj.mjOBJ_JOINT.value, name);
      if (j < 0 && !name.startsWith('head_')) throw new Error(msg.physics.missingJoint(name));
      return { q: j < 0 ? -1 : runtime.model.jnt_qposadr[j], v: j < 0 ? -1 : runtime.model.jnt_dofadr[j] };
    });
    runtime.superSonic = new SuperSonicLite(asset, slots);
    runtime.superSonicOrder = runtime.meta.controlled_q.map((q) => slots.findIndex((slot) => slot.q === q));
    runtime.superSonicBase = mj.mj_name2id(runtime.model, mj.mjtObj.mjOBJ_BODY.value, 'base_link');
    if (runtime.superSonicOrder.includes(-1)) throw new Error(msg.physics.incompleteMap);
    runtime.superSonicActuators = runtime.superSonicOrder.map((index, i) => {
      const [kp, kd] = asset.config.gains[index];
      const inertia = runtime.model.dof_M0[runtime.meta.driven_v[i]];
      return { kp, kd: Math.max(kd, 2 * Math.sqrt(kp * inertia)), force: asset.config.force[index] };
    });
    runtime.superSonicShoulders = ['left', 'right'].map((side) =>
      mj.mj_name2id(runtime.model, mj.mjtObj.mjOBJ_JOINT.value, `${side}_shoulder_pitch_joint`),
    );
  }
  const { model, data, superSonicBase: base } = runtime;
  mj.mj_kinematics(model, data);
  const wrists = targets.map((target, side) => {
    ik.setTargetRotation(target);
    const position = new Vector3(...target.slice(0, 3).map((row) => row[3]));
    const anchor = new Vector3().fromArray(data.xanchor, runtime.superSonicShoulders[side] * 3);
    position.sub(anchor);
    if (position.lengthSq() > asset.config.reach[side] ** 2) position.setLength(asset.config.reach[side]);
    return [...position.add(anchor).toArray(), ...ik.quat.GetView()];
  });
  const joints = await runtime.superSonic.solve(data, wrists, data.xpos.subarray(base * 3, base * 3 + 3));
  return runtime.superSonicOrder.map((index) => joints[index]);
}

const superSonicDue = (runtime) =>
  runtime.data.time + 1e-9 >= runtime.lastSolve + (runtime.superSonic?.config.dt ?? 0.02);

function solveTargets() {
  if (active?.robot && active.robot.state !== 'RUN') return;
  if (
    ikTask ||
    !running ||
    !active ||
    active.paused ||
    (active.drive && !active.tracking) ||
    (!active.dirty && requestedBackend !== 'SuperSonicLite')
  )
    return;
  const current = active,
    id = token,
    revision = current.revision;
  const tracking = requestedBackend === 'KeyIK',
    sonic = requestedBackend === 'SuperSonicLite';
  if (
    sonic ? !superSonicDue(current) : tracking && current.data.time + 1e-9 < current.lastSolve + keyikInterval
  )
    return;
  const isCurrent = () => current === active && id === token && running && revision === current.revision;
  const { targets, target, bodyYaw } = current;
  if (tracking || sonic) current.lastSolve = current.data.time;
  current.dirty = false;
  ikTask = Promise.resolve()
    .then(async () => {
      const result = sonic
        ? await solveSuperSonic(current, structuredClone(targets), isCurrent)
        : tracking
          ? await ik.keyik.solve(targets, target, bodyYaw)
          : ik.solveDaqp(targets, target, !!current.extension.precisionIK, 0.15);
      if (result && isCurrent()) {
        if (sonic) setSuperSonicActuation(current, true);
        else
          current.dirty ||=
            (tracking || ik.needsRefinement) &&
            result.some((q, i) => Math.abs(q - target[i]) > (tracking ? 1e-4 : 1e-5));
        target.set(result);
      }
    })
    .catch((error) => {
      if (isCurrent()) failPhysics(error);
    })
    .finally(() => {
      ikTask = null;
      if (!isCurrent() && requestedBackend === 'SuperSonicLite') {
        if (current === active && revision === current.revision) current.lastSolve = -Infinity;
        solveTargets();
      }
    });
}

const clock = new PhysicsClock({
  interval: () => (requestedBackend === 'KeyIK' ? keyikInterval : 0.008),
  catchUp: () => active.extension.catchUp === true,
  canStep: () =>
    requestedBackend !== 'SuperSonicLite' ||
    (active.robot && active.robot.state !== 'RUN') ||
    (!ikTask && !superSonicDue(active)),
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
  resetSuperSonic(selected);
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
          const [extension] = await Promise.all([
            module,
            sceneTask,
            ...extensionTasks,
            engineReady,
            solverReady,
            idle,
          ]);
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
  } else if (
    message.type === 'backend' &&
    ['KeyIK', 'DAQP', 'SuperSonicLite'].includes(message.value) &&
    requestedBackend !== message.value
  ) {
    requestedBackend = message.value;
    current.revision++;
    resetSuperSonic(current);
    current.lastSolve = -Infinity;
    current.dirty = true;
    solveTargets();
  } else return false;
  return true;
}

export async function createMotionBackend(name, id) {
  token = id;
  const groups = scenePhysicsGroups(name);
  const keys = [
    ...scenePhysicsFiles(name),
    ...groups.flatMap(({ resources }) => resources.filter((key) => !retainedResources.has(key))),
  ];
  await Promise.all([initialize(id, null), downloads.load(keys)]);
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

export async function workspaceEngine(id, environment) {
  token = id;
  await Promise.all([
    initialize(id, environment.teleop ? 'KeyIK' : null),
    environment.engines?.includes('Jolt') &&
      downloads.load(['jolt']).then(() => progress('particles', 'done', id)),
  ]);
  if (environment.teleop) progress('ik', 'done', id);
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
  const { runtime } = world;
  const { meta } = runtime;
  if (teleop) {
    ik.model.body_pos.set(meta.ik_body_pos.flat());
    const base = ik.meta.base * 3;
    meta.ikOrigin = Array.from(ik.model.body_pos.subarray(base, base + 3));
  }
  return {
    ...world,
    control(input) {
      if (input.type === 'backend') requestedBackend = input.value;
      else world.control(input);
    },
    snapshot(id, extra) {
      snapshot(runtime, id, 'snapshot', undefined, extra);
    },
    async solveTeleop(targets, joints, yaw, slot, data) {
      if (!teleop) throw Error(msg.physics.noTools);
      if (requestedBackend === 'KeyIK') return Array.from(await ik.keyik.solve(targets, joints, yaw));
      if (requestedBackend === 'SuperSonicLite') {
        const origin = meta.ikOrigin;
        const wrists = targets.map((target) => {
          ik.setTargetRotation(target);
          return [...target.slice(0, 3).map((row, i) => row[3] - origin[i]), ...ik.quat.GetView()];
        });
        const result = await solvePolicy(slot, wrists, {
          qpos: slot.meta.qadr.map((i) => data.qpos[i]),
          qvel: slot.meta.dofs.map((i) => data.qvel[i]),
        });
        return slot.meta.joints.slice(0, joints.length).map((name) => result[name]);
      }
      return Array.from(ik.solveDaqp(targets, joints, !!runtime.extension.precisionIK, 0.15));
    },
  };
}
