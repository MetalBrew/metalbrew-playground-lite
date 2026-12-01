import * as ort from 'onnxruntime-web/wasm';
import { Quaternion, Vector3 } from 'three';

let wasmReady;
export async function loadInference(downloads, key) {
  wasmReady ??= downloads.load(['ort']).then(([bytes]) => {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmBinary = bytes.buffer;
  }).catch((error) => { wasmReady = undefined; throw error; });
  const [, [weights]] = await Promise.all([wasmReady, downloads.load([key])]);
  const session = await ort.InferenceSession.create(weights, { executionProviders: ['wasm'] });
  downloads.release([key]);
  ort.env.wasm.wasmBinary = undefined;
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
    this.feeds = { poses: new ort.Tensor('float32', this.poses, [1, 2, 7]) };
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

  solve(targets, joints, yaw, translation) {
    const operation = this.tail.then(() => this.infer(targets, joints, yaw, translation));
    this.tail = operation.catch(() => {});
    return operation;
  }

  async infer(targets, joints, yaw, translation) {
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
      if (translation) position.add(translation);
      position.sub(anchor).applyQuaternion(inverse).add(anchor);
      shoulder.fromArray(data.xanchor, meta.shoulders[side] * 3);
      offset.copy(position).sub(shoulder);
      if (offset.lengthSq() > meta.reach[side] ** 2) position.copy(shoulder).add(offset.setLength(meta.reach[side]));
      position.sub(base).toArray(this.poses, index);
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) this.matrix[3 * i + j] = target[i][j];
      mj.mju_mat2Quat(this.rotation, this.matrix);
      const [w, x, y, z] = this.rotation.GetView();
      const rotation = this.quaternion.set(x, y, z, w).premultiply(inverse).normalize();
      this.poses.set([rotation.w, rotation.x, rotation.y, rotation.z], index + 3);
    }
    const { joint_angles: result } = await this.session.run(this.feeds);
    try {
      if (result.data.length !== meta.network_joints.length || !result.data.every(Number.isFinite)) {
        throw new Error('Locus 返回无效关节位置');
      }
      result.data.forEach((value, i) => { data.qpos[meta.network_joints[i]] = value; });
      if (meta.yaw_q !== null) data.qpos[meta.yaw_q] = yaw;
      return data.qpos.slice();
    } finally { result.dispose(); }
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
      if (session.inputNames.length !== 1 || session.inputNames[0] !== 'poses') throw new Error('Locus 权重输入与模型不匹配');
      const model = mj.MjModel.mj_loadModel(filename, vfs);
      if (!model) throw new Error('无法加载 Locus 模型');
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

export async function loadCadence(downloads, robot) {
  const root = `physics/cadence-${robot === 'semi_lv1_lift' ? 'semi_lv1' : robot}`;
  await downloads.load([`${root}.json`]);
  const meta = downloads.json(`${root}.json`);
  const session = await loadInference(downloads, `${root}.onnx`);
  downloads.release([`${root}.json`]);
  return {
    meta,
    async solve(history) {
      const states = new ort.Tensor('float32', Float32Array.from(history), [1, meta.history, 2 * meta.joint_names.length]);
      try {
        const { tau } = await session.run({ states });
        try { return Array.from(tau.data); }
        finally { tau.dispose(); }
      } finally { states.dispose(); }
    },
  };
}
