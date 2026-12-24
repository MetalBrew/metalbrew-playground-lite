import { msg } from '../locales/index.js';
import { Tensor } from 'onnxruntime-web/wasm';
import { createInference } from './robot-inference.js';

const metadata = 'physics/supersonic-lite.json';

export async function loadSuperSonicLite(downloads) {
  await downloads.load([metadata]);
  const config = downloads.json(metadata);
  const parts = await downloads.load(config.parts);
  try {
    const model = new Uint8Array(config.bytes);
    let offset = 0;
    for (const part of parts) {
      model.set(part, offset);
      offset += part.length;
    }
    const digest = await crypto.subtle.digest('SHA-256', model);
    const hex = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
    if (offset !== model.length || hex !== config.sha256) throw new Error(msg.sonic.checksum);
    const session = await createInference(downloads, Promise.resolve(model));
    if (
      session.inputNames.join(',') !== 'proprio,ref_kp' ||
      session.outputNames.join(',') !== 'action,joint_pos_target'
    ) {
      await session.release();
      throw new Error(msg.sonic.interface);
    }
    return { config, session };
  } finally {
    downloads.release([metadata, ...config.parts]);
  }
}

export class SuperSonicLite {
  constructor({ config, session }, slots) {
    this.config = config;
    this.session = session;
    this.slots = slots;
    this.action = new Float32Array(config.joints.length);
    this.width = 3 * this.action.length;
    this.history = new Float32Array(config.history * this.width);
    this.reference = new Float32Array((config.horizon + 1) * 21);
    this.rotation = new Float32Array(8);
    this.inputs = {
      proprio: new Tensor('float32', this.history, [config.history, this.width]),
      ref_kp: new Tensor('float32', this.reference, [config.horizon + 1, 3, 7]),
    };
  }

  async solve(data, wrists, origin) {
    const { config, slots, action, history, width, reference } = this;
    const last = history.length - width;
    history.copyWithin(0, width);
    slots.forEach(({ q, v }, i) => {
      history[last + i] = q < 0 ? 0 : data.qpos[q] - config.default[i];
      history[last + action.length + i] = v < 0 ? 0 : data.qvel[v];
      history[last + 2 * action.length + i] = action[i];
    });
    if (!this.started) {
      for (let i = 0; i < last; i += width) history.copyWithin(i, last);
      this.started = true;
    }
    reference.set(data.head ?? config.head);
    wrists.forEach((pose, side) => {
      const i = side + 1;
      for (let j = 0; j < 3; j++) reference[i * 7 + j] = pose[j] - origin[j];
      let dot = 0;
      for (let j = 0; j < 4; j++) dot += this.rotation[side * 4 + j] * pose[j + 3];
      const sign = dot < 0 || (dot === 0 && pose[3] < 0) ? -1 : 1;
      for (let j = 0; j < 4; j++) reference[i * 7 + 3 + j] = this.rotation[side * 4 + j] = sign * pose[j + 3];
    });
    for (let i = 21; i < reference.length; i += 21) reference.copyWithin(i, 0, 21);
    const result = await this.session.run(this.inputs);
    try {
      const { action: next, joint_pos_target: target } = result;
      if (
        [next, target].some(
          (tensor) => tensor.data.length !== action.length || !tensor.data.every(Number.isFinite),
        )
      ) {
        throw new Error(msg.sonic.position);
      }
      action.set(next.data);
      return target.data.slice();
    } finally {
      Object.values(result).forEach((tensor) => tensor.dispose());
    }
  }

  dispose() {
    Object.values(this.inputs).forEach((tensor) => tensor.dispose());
  }
}
