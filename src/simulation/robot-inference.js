import { BoxQP } from './qp.js';
import { msg } from '../locales/index.js';
import * as ort from 'onnxruntime-web/wasm';
import { Quaternion, Vector3 } from 'three';

let wasmReady;
export async function createInference(downloads, weightsTask) {
  wasmReady ??= downloads
    .load(['ort'])
    .then(([bytes]) => {
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.wasmBinary = bytes.buffer;
    })
    .catch((error) => {
      wasmReady = undefined;
      throw error;
    });
  const [, weights] = await Promise.all([wasmReady, weightsTask]);
  return ort.InferenceSession.create(weights, { executionProviders: ['wasm'] });
}

export async function loadIK(downloads, key, mode) {
  const session = await createInference(
    downloads,
    downloads.load([key]).then(([bytes]) => bytes),
  );
  const [input, output] = mode === 'policyik' ? ['obs', 'gains'] : ['poses', 'angles'];
  if (session.inputNames.join() !== input || session.outputNames.join() !== output) {
    await session.release();
    throw new Error(msg.keyik.interface);
  }
  return session;
}

class Hands {
  constructor(mj, model, meta, session) {
    this.mj = mj;
    this.model = model;
    this.meta = meta;
    this.data = new mj.MjData(model);
    this.jp = new mj.DoubleBuffer(3 * model.nv);
    this.jr = new mj.DoubleBuffer(3 * model.nv);
    this.quat = new mj.DoubleBuffer(4);
    this.targetRotation = Array(9).fill(0);
    this.session = session;
    const n = model.nv;
    this.local = new mj.DoubleBuffer(3);
    this.world = new mj.DoubleBuffer(3);
    this.qp = new BoxQP(mj, n);
    this.position = new Vector3();
    this.shoulder = new Vector3();
  }

  setJoints(joints) {
    const { data, meta } = this;
    for (const j of meta.joints) data.qpos[j] = Math.max(meta.lower[j], Math.min(meta.upper[j], joints[j]));
  }

  targetQuat(target) {
    for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) this.targetRotation[j * 3 + k] = target[j][k];
    this.mj.mju_mat2Quat(this.quat, this.targetRotation);
    return this.quat.GetView();
  }

  jacobian(body, quat) {
    const { mj, model, data } = this;
    const current = data.xquat.subarray(body * 4, body * 4 + 4);
    mj.mju_subQuat(this.local, quat, current);
    mj.mju_rotVecQuat(this.world, this.local.GetView(), current);
    mj.mj_jacBody(model, data, this.jp, this.jr, body);
  }
}

export class KeyIKHands extends Hands {
  constructor(mj, model, meta, session) {
    super(mj, model, meta, session);
    this.poses = new Float32Array(14);
    this.feeds = { poses: new ort.Tensor('float32', this.poses, [1, 2, 7]) };
    this.targets = new Float64Array(meta.frames.length * 7);
    this.frames = meta.frames.map(([body, position, rotation], i) => ({
      body,
      position,
      rotation,
      offset: i * 7,
      quat: this.targets.subarray(i * 7 + 3, i * 7 + 7),
    }));
    this.axis = new Vector3(0, 0, 1);
    this.inverse = new Quaternion();
    this.quaternion = new Quaternion();
    this.anchor = new Vector3();
    this.base = new Vector3();
    this.shoulderMargin = new Float64Array(meta.roll.length);
    this.error = new Float64Array(6);
  }

  async solve(targets, joints, { yaw, planned = false } = {}) {
    const { mj, poses, position, inverse, anchor, base, shoulder } = this;
    const { model, data, meta } = this,
      q = meta.yaw_q;
    this.setJoints(joints);
    yaw = Number.isFinite(yaw) ? Math.max(meta.lower[q], Math.min(meta.upper[q], yaw)) : data.qpos[q];
    data.qpos[q] = model.qpos0[q];
    mj.mj_kinematics(model, data);
    base.fromArray(data.xpos, meta.base * 3);
    anchor.fromArray(data.xanchor, meta.yaw_joint * 3);
    inverse.setFromAxisAngle(this.axis, model.qpos0[q] - yaw);
    for (let side = 0; side < 2; side++) {
      const target = targets[side],
        i = side * 7;
      position.set(target[0][3], target[1][3], target[2][3]);
      if (planned) position.toArray(this.targets, i);
      position.sub(anchor).applyQuaternion(inverse).add(anchor);
      shoulder.fromArray(data.xanchor, meta.shoulders[side] * 3);
      position.sub(shoulder).clampLength(0, meta.reach[side]).add(shoulder).sub(base).toArray(poses, i);
      // Match OS GMRTargets in the yaw-neutral base frame, before adding the world offset.
      if (meta.roll.length) {
        const { x, y, z } = position;
        const margin = Math.min(x, 0.32 - x, 0.18 - Math.abs(y), z - 0.06, 0.54 - z);
        const proximity = Math.max(0, Math.min(1, margin / 0.1));
        this.shoulderMargin[side] = 0.08 - 0.03 * proximity;
        this.frames[side].rotation = meta.frames[side][2] * (1 - 0.6 * proximity);
      }
      if (!planned) position.add(base).toArray(this.targets, i);
      const quat = this.targetQuat(target);
      if (planned) this.targets.set(quat, i + 3);
      const r = this.quaternion.set(quat[1], quat[2], quat[3], quat[0]).premultiply(inverse).normalize();
      poses[i + 3] = r.w;
      poses[i + 4] = r.x;
      poses[i + 5] = r.y;
      poses[i + 6] = r.z;
      if (!planned) this.targets.set(poses.subarray(i + 3, i + 7), i + 3);
    }
    if (!poses.every(Number.isFinite)) throw new Error(msg.keyik.invalid);
    const { angles } = await this.session.run(this.feeds);
    try {
      if (angles.data.length !== model.nq + 2) throw new Error(msg.keyik.interface);
      if (!angles.data.every(Number.isFinite)) throw new Error(msg.keyik.invalid);
      data.qpos.set(angles.data.subarray(0, model.nq));
      data.qpos[q] = planned ? yaw : model.qpos0[q];
    } finally {
      angles.dispose();
    }
    mj.mj_kinematics(model, data);
    const { xpos, xquat } = data;
    for (let i = 2; i < this.frames.length; i++) {
      const { body, offset } = this.frames[i];
      for (let k = 0; k < 3; k++) this.targets[offset + k] = xpos[body * 3 + k];
      for (let k = 0; k < 4; k++) this.targets[offset + 3 + k] = xquat[body * 4 + k];
    }
    this.setJoints(joints);
    if (planned) {
      for (let i = 0; i < 16; i++) {
        if (!this.refine(i ? 32 : 8, true)) break;
      }
    } else {
      data.qpos[q] = model.qpos0[q];
      this.refine(2);
      this.refine(8);
      data.qpos[q] = yaw;
    }
    return data.qpos;
  }

  refine(priority, planned = false) {
    const { mj, model, data, meta, targets, error } = this;
    const { H, g, lower, upper } = this.qp;
    const n = model.nv;
    mj.mj_kinematics(model, data);
    mj.mj_comPos(model, data);
    const { xpos, qpos } = data;
    H.fill(0);
    g.fill(0);
    let cost = 0;
    for (let i = 0; i < this.frames.length; i++) {
      const { body, position, rotation, offset, quat } = this.frames[i];
      this.jacobian(body, quat);
      const jp = this.jp.GetView(),
        jr = this.jr.GetView(),
        world = this.world.GetView();
      let norm = 0;
      for (let k = 0; k < 3; k++) {
        const p = (error[k] = (targets[offset + k] - xpos[body * 3 + k]) * position);
        const r = (error[k + 3] = world[k] * rotation);
        norm += p * p + r * r;
      }
      const scale = i < 2 ? (priority * priority) / (1 + 3 * norm) : 1;
      cost += scale * norm;
      if (planned && i === 1 && cost < (0.004 * priority) ** 2) return false;
      for (let row = position ? 0 : 3; row < 6; row++) {
        const J = row < 3 ? jp : jr,
          weight = row < 3 ? position : rotation,
          start = (row % 3) * n;
        if (!planned) J[start + meta.yaw_q] = 0;
        for (let j = 0; j < n; j++) {
          const value = J[start + j] * weight * scale;
          if (!value) continue;
          g[j] -= value * error[row];
          for (let k = 0; k <= j; k++) H[j * n + k] += value * weight * J[start + k];
        }
      }
    }
    if (!Number.isFinite(cost)) throw new Error(msg.keyik.invalid);
    for (let j = 0; j < n; j++) {
      H[j * n + j] += (planned ? 4 : 0.01) + 0.4 * cost;
      lower[j] = Math.max(-0.2, meta.lower[j] - qpos[j]);
      upper[j] = Math.min(0.2, meta.upper[j] - qpos[j]);
    }
    for (let hand = 0; hand < meta.roll.length; hand++) {
      const [j, side] = meta.roll[hand];
      const gap = this.shoulderMargin[hand] - side * qpos[j];
      if (gap > 0) {
        H[j * n + j] += 6;
        g[j] -= side * 6 * gap;
      }
    }
    const delta = this.qp.solve();
    if (!delta) throw new Error(msg.keyik.invalid);
    for (let i = 0; i < n; i++) qpos[i] += delta[i];
    return planned && delta.some((v) => Math.abs(v) > 1e-5);
  }
}

const dt = 0.01;
const fineStep = 0.16 * dt;
const rotationScale = 0.12;
const waistCost = [4, 12, 12];
const speed = [0.9, 0.45, 0.45];
const travel = [0.08, 0.03, 0.03];
const blend = -Math.expm1(-dt / 0.035);
const clamp = (x, low, high) => Math.max(low, Math.min(high, x));

export class PolicyIKHands extends Hands {
  constructor(mj, model, meta, session) {
    super(mj, model, meta, session);
    this.obs = new Float32Array(56);
    this.feeds = { obs: new ort.Tensor('float32', this.obs, [1, 56]) };
    this.prev = new Float64Array(17);
    this.velocity = new Float64Array(17);
    this.goals = meta.wrists.map(() => ({ pos: new Float64Array(3), quat: new Float64Array(4) }));
  }

  objective() {
    const { mj, model, data, meta, obs } = this;
    const { H, g } = this.qp;
    const n = model.nv;
    H.fill(0);
    g.fill(0);
    mj.mj_comPos(model, data);
    let cost = 0;
    for (let side = 0; side < 2; side++) {
      const body = meta.wrists[side];
      const { pos, quat } = this.goals[side];
      this.jacobian(body, quat);
      const world = this.world.GetView();
      for (let block = 0; block < 2; block++) {
        const J = (block ? this.jr : this.jp).GetView();
        const weight = block ? rotationScale : 1;
        let norm = 0;
        for (let row = 0; row < 3; row++) {
          const error = block ? world[row] : pos[row] - data.xpos[body * 3 + row];
          norm += error * error;
          const start = row * n;
          for (let j = 0; j < n; j++) {
            const value = J[start + j] * weight * weight;
            if (!value) continue;
            g[j] -= value * error;
            for (let k = 0; k <= j; k++) H[j * n + k] += value * J[start + k];
          }
        }
        cost += norm * weight * weight;
        obs[51 + (1 - side) * 2 + block] = Math.sqrt(norm) / (block ? 0.01745 : 0.001);
      }
    }
    if (!Number.isFinite(cost)) throw Error(msg.keyik.invalid);
    return cost;
  }

  async refine(delta) {
    const { obs, velocity, prev } = this;
    let peak = 0;
    for (let j = 0; j < 17; j++) peak = Math.max(peak, Math.abs(delta[j]) / fineStep);
    const normalization = Math.max(1, peak);
    for (let j = 0; j < 17; j++) {
      obs[j] = delta[j] / (fineStep * normalization);
      obs[17 + j] = velocity[j] / 0.16;
      obs[34 + j] = prev[j];
    }
    obs[55] = peak * 0.05;
    const { gains } = await this.session.run(this.feeds);
    const [kp, kd, smooth] = gains.data;
    gains.dispose();
    if (!Number.isFinite(kp + kd + smooth)) throw Error(msg.keyik.invalid);
    let scale = 1;
    for (let j = 0; j < 17; j++) {
      const command = kp * 0.6 * obs[j] * normalization - kd * obs[17 + j];
      obs[j] = command;
      scale = Math.max(scale, Math.abs(command));
    }
    for (let j = 0; j < 17; j++) {
      const command = obs[j] / scale;
      prev[j] = command + smooth * (prev[j] - command);
    }
  }

  async solve(targets, joints, { yaw, planned = false } = {}) {
    const { mj, model, meta, data, position, shoulder, prev, velocity, obs } = this;
    const { H, g, lower, upper } = this.qp;
    if (planned || this.tracking !== targets) {
      this.setJoints(joints);
      this.tracking = planned ? null : targets;
      prev.fill(0);
      velocity.fill(0);
    }
    mj.mj_kinematics(model, data);
    for (let side = 0; side < 2; side++) {
      const target = targets[side];
      const { pos, quat } = this.goals[side];
      position.set(target[0][3], target[1][3], target[2][3]);
      if (!planned) {
        shoulder.fromArray(data.xanchor, meta.shoulders[side] * 3);
        position.sub(shoulder).clampLength(0, meta.reach[side]).add(shoulder);
      }
      position.toArray(pos);
      quat.set(this.targetQuat(target));
    }
    let yawGoal = null;
    if (Number.isFinite(yaw)) {
      const diff = yaw - data.qpos[0];
      yawGoal = clamp(
        data.qpos[0] + Math.atan2(Math.sin(diff), Math.cos(diff)),
        meta.lower[0] + 0.005,
        meta.upper[0] - 0.005,
      );
    }
    for (let i = 0; i < (planned ? 80 : 1); i++) {
      if (i) mj.mj_kinematics(model, data);
      const cost = this.objective();
      const yawError = yawGoal === null ? 0 : yawGoal - data.qpos[0];
      const fine =
        Math.max(obs[51], obs[53]) < 6 &&
        Math.max(obs[52], obs[54]) * 0.01745 * rotationScale < 0.008 &&
        Math.abs(yawError) < 0.001 &&
        (planned || velocity.every((v) => Math.abs(v) < 0.08));
      if (fine && Math.max(obs[51], obs[52], obs[53], obs[54]) <= 0.35) {
        prev.fill(0);
        velocity.fill(0);
        break;
      }
      for (let j = 0; j < model.nv; j++) {
        const q = data.qpos[j];
        const weight = waistCost[j] ?? 1;
        const limit = planned ? (travel[j] ?? 0.18) : (speed[j] ?? 2.8) * dt;
        const bias = j === 0 && yawGoal !== null ? 0.01 : (planned && i >= 12 ? 1e-8 : 1e-4) * weight;
        H[j * model.nv + j] += fine ? 0.0004 * weight : bias + cost + (planned ? 0.00005 : 0.0005);
        if (!fine) g[j] -= bias * (planned ? joints[j] - q : j === 0 ? yawError : 0);
        lower[j] = meta.lower[j] - q;
        upper[j] = meta.upper[j] - q;
        if (!fine) {
          lower[j] = Math.max(-limit, 0.95 * (lower[j] + 0.005));
          upper[j] = Math.min(limit, 0.95 * (upper[j] - 0.005));
        }
      }
      const delta = this.qp.solve();
      if (!delta) throw Error(msg.keyik.invalid);
      if (fine) await this.refine(delta);
      else prev.fill(0);
      let peak = 0;
      const q = data.qpos;
      for (let j = 0; j < model.nv; j++) {
        const step = fine ? fineStep * prev[j] : delta[j];
        const next = clamp(q[j] + step * (planned ? 1 : blend), meta.lower[j] + 0.005, meta.upper[j] - 0.005);
        velocity[j] = planned ? 0 : (next - q[j]) / dt;
        peak = Math.max(peak, Math.abs(next - q[j]));
        q[j] = next;
      }
      if (peak < 1e-7) break;
    }
    return data.qpos;
  }
}
