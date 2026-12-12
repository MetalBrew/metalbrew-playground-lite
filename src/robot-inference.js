import { msg } from './language.js';
import * as ort from 'onnxruntime-web/wasm';
import { Quaternion, Vector3 } from 'three';

let wasmReady;
export async function createInference(downloads, weightsTask) {
  wasmReady ??= downloads.load(['ort']).then(([bytes]) => {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmBinary = bytes.buffer;
  }).catch((error) => { wasmReady = undefined; throw error; });
  const [, weights] = await Promise.all([wasmReady, weightsTask]);
  return ort.InferenceSession.create(weights, { executionProviders: ['wasm'] });
}

export async function loadInference(downloads, key) {
  const session = await createInference(downloads, downloads.load([key]).then(([bytes]) => bytes));
  downloads.release([key]);
  if (!['poses,previous', 'poses,previous,velocity'].includes(session.inputNames.join(',')) || !session.outputNames.includes('joint_angles')) {
    await session.release();
    throw new Error(msg.locus.outdated);
  }
  return session;
}

export class Locus {
  constructor(mj, model, data, meta, session) {
    this.mj = mj;
    this.model = model;
    this.data = data;
    this.meta = meta;
    this.session = session;
    this.poses = new Float32Array(14);
    const count = meta.network_joints.length;
    this.previous = new Float32Array(count);
    this.velocity = new Float32Array(count);
    this.feeds = {
      poses: new ort.Tensor('float32', this.poses, [1, 2, 7]),
      previous: new ort.Tensor('float32', this.previous, [1, count]),
      ...(session.inputNames.includes('velocity') ? { velocity: new ort.Tensor('float32', this.velocity, [1, count]) } : {}),
    };
    this.stationary = session.outputNames.includes('posture_step');
    this.coupled = meta.network_names.some((name) => name.startsWith('waist_'));
    this.sides = ['left_', 'right_'].map(side => meta.network_names.flatMap((name, i) => name.startsWith(side) ? [i] : []));
    this.trials = new Float32Array(3 * count);
    this.trialPoses = new Float32Array(3 * this.poses.length);
    this.trialFeeds = {
      previous: new ort.Tensor('float32', this.trials, [3, count]),
      poses: new ort.Tensor('float32', this.trialPoses, [3, 2, 7]),
    };
    this.rotation = new mj.DoubleBuffer(4);
    this.inverse = new Quaternion();
    this.quaternion = new Quaternion();
    this.yAxis = new Vector3(0, 0, 1);
    this.anchor = new Vector3();
    this.base = new Vector3();
    this.position = new Vector3();
    this.shoulder = new Vector3();
    this.offset = new Vector3();
    this.matrix = new Float64Array(9);
    this.tail = Promise.resolve();
  }

  solve(targets, joints, policy, yaw) {
    const operation = this.tail.then(() => this.infer(targets, joints, policy, yaw));
    this.tail = operation.catch(() => {});
    return operation;
  }

  async infer(targets, joints, policy, yaw) {
    const { mj, model, data, meta, position, inverse, anchor, base, shoulder, offset } = this;
    data.qpos.set(joints);
    if (meta.yaw_q !== null) {
      yaw = Number.isFinite(yaw) ? yaw : joints[meta.yaw_q];
      data.qpos[meta.yaw_q] = meta.home[meta.yaw_q];
    }
    mj.mj_kinematics(model, data);
    if (meta.base === null) base.set(0, 0, 0);
    else base.fromArray(data.xpos, meta.base * 3);
    if (meta.yaw_joint === null) {
      inverse.identity();
      anchor.set(0, 0, 0);
    } else {
      inverse.setFromAxisAngle(this.yAxis, meta.home[meta.yaw_q] - yaw);
      anchor.fromArray(data.xanchor, meta.yaw_joint * 3);
    }
    for (let side = 0; side < targets.length; side++) {
      const target = targets[side], index = side * 7;
      position.set(target[0][3], target[1][3], target[2][3]);
      position.sub(anchor).applyQuaternion(inverse).add(anchor);
      shoulder.fromArray(data.xanchor, meta.shoulders[side] * 3);
      offset.copy(position).sub(shoulder);
      if (offset.lengthSq() > meta.reach[side] ** 2) position.copy(shoulder).add(offset.setLength(meta.reach[side]));
      if (policy.positions) policy.positions[side] = position.toArray();
      position.sub(base).toArray(this.poses, index);
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) this.matrix[3 * i + j] = target[i][j];
      mj.mju_mat2Quat(this.rotation, this.matrix);
      const [w, x, y, z] = this.rotation.GetView();
      const rotation = this.quaternion.set(x, y, z, w).premultiply(inverse).normalize();
      this.poses.set([rotation.w, rotation.x, rotation.y, rotation.z], index + 3);
    }
    this.previous.set(policy.previous ?? meta.network_home);
    this.velocity.fill(0);
    if (policy.velocity) this.velocity.set(policy.velocity);
    const outputs = await this.session.run(this.feeds, this.stationary ? ['joint_angles', 'posture', 'accurate'] : ['joint_angles']);
    const result = outputs.joint_angles;
    try {
      if (this.stationary) await this.refinePosture(outputs, policy);
      if (result.data.length !== meta.network_joints.length || !result.data.every(Number.isFinite)) {
        throw new Error(msg.locus.invalid);
      }
      result.data.forEach((value, i) => { data.qpos[meta.network_joints[i]] = value; });
      policy.previous = Array.from(result.data);
      policy.velocity = Array.from(result.data, (value, i) => Math.fround(value - this.previous[i]));
      if (meta.yaw_q !== null) data.qpos[meta.yaw_q] = yaw;
      return data.qpos.slice();
    } finally { Object.values(outputs).forEach(tensor => tensor.dispose()); }
  }

  async refinePosture(outputs, policy) {
    const { poses, previous, meta, trials, trialPoses, trialFeeds, session, coupled, sides } = this;
    const goal = Array.from(poses), count = previous.length;
    const posture = outputs.posture.data, accurate = outputs.accurate.data;
    if (!policy.stationary || goal.some((value, i) => value !== policy.stationary.goal[i])) {
      policy.stationary = { goal, held: 0, step: 0, ready: [false, false], target: Array(count).fill(0) };
      return;
    }
    const state = { ...policy.stationary, ready: [...policy.stationary.ready], target: [...policy.stationary.target] };
    policy.stationary = state;
    if (++state.held < 6) return;
    const starts = meta.restart_postures ?? [];
    if (!state.ready.every((ready, side) => ready || accurate[side]) && state.step < 10 * (1 + Math.floor(starts.length / 3))) {
      for (let i = 0; i < 3; i++) trialPoses.set(poses, i * poses.length);
      if (state.step === 0) {
        trials.set(posture);
        previous.forEach((angle, i) => {
          trials[count + i] = (posture[i] + meta.network_home[i]) * .5;
          trials[2 * count + i] = (posture[i] + angle) * .5;
        });
      } else if (state.step % 10 === 0) {
        const start = (state.step / 10 - 1) * 3;
        for (let i = 0; i < 3; i++) trials.set(starts[start + i], i * count);
      } else trials.set(state.trials);
      let matches;
      for (let i = 0; i < 2; i++) {
        const trial = await session.run(trialFeeds, ['posture_step', 'posture_accurate']);
        try {
          trials.set(trial.posture_step.data);
          matches = Array.from(trial.posture_accurate.data);
        } finally { Object.values(trial).forEach(tensor => tensor.dispose()); }
      }
      state.step++;
      state.trials = Array.from(trials);
      for (let side = 0; side < 2; side++) {
        if (state.ready[side]) continue;
        const best = [0, 1, 2].find(i => coupled ? matches[i * 2] && matches[i * 2 + 1] : matches[i * 2 + side]);
        if (best === undefined) continue;
        if (coupled) {
          state.target = Array.from(trials.slice(best * count, (best + 1) * count));
          state.ready.fill(true);
          break;
        }
        for (const j of sides[side]) state.target[j] = trials[best * count + j];
        state.ready[side] = true;
      }
    }
    const result = outputs.joint_angles.data;
    const groups = coupled ? [Array.from(previous.keys())] : sides;
    groups.forEach((indices, side) => {
      if (!state.ready[side]) return;
      const delta = indices.map(j => state.target[j] - previous[j]);
      const scale = .1 / Math.max(.1, ...delta.map(Math.abs));
      indices.forEach((j, i) => { result[j] = previous[j] + delta[i] * scale; });
    });
  }
}

export function loadLocus(mj, downloads, robot) {
  const root = `physics/locus-${robot}`;
  return (async () => {
    const [bytes] = await downloads.load([`${root}.mjb`, `${root}.json`]);
    const meta = downloads.json(`${root}.json`);
    const session = await loadInference(downloads, meta.weights);
    const filename = `/${robot}-ik.mjb`;
    mj.FS.writeFile(filename, bytes);
    const vfs = new mj.MjVFS();
    try {
      const model = mj.MjModel.mj_loadModel(filename, vfs);
      if (!model) throw new Error(msg.locus.failed);
      const data = new mj.MjData(model);
      const solver = new Locus(mj, model, data, meta, session);
      data.qpos.set(meta.initial);
      mj.mj_kinematics(model, data);
      const home = meta.wrists.map((body) => Array.from({ length: 3 }, (_, i) => [
        ...data.xmat.subarray(body * 9 + i * 3, body * 9 + i * 3 + 3), data.xpos[body * 3 + i],
      ]));
      return { solver, home, meta };
    } catch (error) {
      await session.release();
      throw error;
    } finally {
      vfs.delete(); mj.FS.unlink(filename);
      downloads.release([`${root}.mjb`, `${root}.json`]);
    }
  })();
}
