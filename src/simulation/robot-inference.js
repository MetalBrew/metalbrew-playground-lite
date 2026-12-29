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

export async function loadKeyIK(downloads, key) {
  const session = await createInference(
    downloads,
    downloads.load([key]).then(([bytes]) => bytes),
  );
  if (session.inputNames.join() !== 'poses' || session.outputNames.join() !== 'angles') {
    await session.release();
    throw new Error(msg.keyik.interface);
  }
  return session;
}

export class KeyIKHands {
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
    this.position = new Vector3();
    this.shoulder = new Vector3();
    this.local = new mj.DoubleBuffer(3);
    this.world = new mj.DoubleBuffer(3);
    this.shoulderMargin = new Float64Array(meta.roll.length);
    this.error = new Float64Array(6);
    this.qp = new BoxQP(mj, n);
  }

  setJoints(joints) {
    const { data, meta } = this;
    for (const j of meta.joints) data.qpos[j] = Math.max(meta.lower[j], Math.min(meta.upper[j], joints[j]));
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
      for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) this.targetRotation[j * 3 + k] = target[j][k];
      mj.mju_mat2Quat(this.quat, this.targetRotation);
      const quat = this.quat.GetView();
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
    const { xpos, xquat, qpos } = data;
    H.fill(0);
    g.fill(0);
    let cost = 0;
    for (let i = 0; i < this.frames.length; i++) {
      const { body, position, rotation, offset, quat } = this.frames[i];
      const current = xquat.subarray(body * 4, body * 4 + 4);
      mj.mju_subQuat(this.local, quat, current);
      mj.mju_rotVecQuat(this.world, this.local.GetView(), current);
      mj.mj_jacBody(model, data, this.jp, this.jr, body);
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
