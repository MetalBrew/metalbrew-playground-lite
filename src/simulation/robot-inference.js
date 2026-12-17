import { loadModels } from './engine.js';
import { msg } from '../locales/index.js';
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
  const session = await createInference(downloads, downloads.load([key]).then(([bytes]) => bytes))
    .finally(() => downloads.release([key]));
  if (session.inputNames.join(',') !== 'poses,previous' || !session.outputNames.includes('joint_angles')) {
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
    this.feeds = {
      poses: new ort.Tensor('float32', this.poses, [1, 2, 7]),
      previous: new ort.Tensor('float32', this.previous, [1, count]),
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
      this.poses[index + 3] = rotation.w;
      this.poses[index + 4] = rotation.x;
      this.poses[index + 5] = rotation.y;
      this.poses[index + 6] = rotation.z;
    }
    this.previous.set(policy.previous ?? meta.network_home);
    const { joint_angles: result } = await this.session.run(this.feeds, ['joint_angles']);
    try {
      const angles = result.data;
      if (angles.length !== meta.network_joints.length || !angles.every(Number.isFinite)) throw new Error(msg.locus.invalid);
      const qpos = data.qpos;
      for (let i = 0; i < angles.length; i++) qpos[meta.network_joints[i]] = angles[i];
      policy.previous = Array.from(angles);
      if (meta.yaw_q !== null) qpos[meta.yaw_q] = yaw;
      return qpos.slice();
    } finally { result.dispose(); }
  }
}

export async function loadLocus(mj, downloads, robot) {
  const root = `physics/locus-${robot}`, files = [`${root}.mjb`, `${root}.json`];
  let model, data, session;
  try {
    const [bytes] = await downloads.load(files);
    const meta = downloads.json(files[1]);
    session = await loadInference(downloads, meta.weights);
    [model] = loadModels(mj, bytes, msg.locus.failed);
    data = new mj.MjData(model);
    data.qpos.set(meta.initial);
    mj.mj_kinematics(model, data);
    const home = meta.wrists.map((body) => Array.from({ length: 3 }, (_, i) => [
      ...data.xmat.subarray(body * 9 + i * 3, body * 9 + i * 3 + 3), data.xpos[body * 3 + i],
    ]));
    return { solver: new Locus(mj, model, data, meta, session), home, meta };
  } catch (error) {
    data?.delete();
    model?.delete();
    await session?.release();
    throw error;
  } finally { downloads.release(files); }
}
