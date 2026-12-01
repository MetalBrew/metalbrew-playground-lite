import { Quaternion } from 'three';

const shippingLabel = 'A07_shipping_label';
const recordableScenes = new Set(['A01_basic', 'A03_parcel', 'A04_popcorn', 'A05_engraving', 'A06_tangram', shippingLabel, 'A09_thermos_filling', 'A10_supermarket', 'A11_coffee', 'A12_printing']);
export const canRecordScene = (scene) => recordableScenes.has(scene);

const vector = (value, length) => (Array.isArray(value) || ArrayBuffer.isView(value)) && value.length === length && value.every(Number.isFinite);
const assetVersion = (value) => typeof value === 'string' && /^[a-f0-9]{16}$/.test(value);

function validShippingState(state) {
  if (!state || !/^\d+:\d+$/.test(state.revision) || !Number.isFinite(state.spring) || !Number.isInteger(state.springGeom) ||
      !Array.isArray(state.springEnds) || state.springEnds.length !== 2 || !state.springEnds.every((end) => vector(end, 3)) ||
      !vector(state.laser, state.laser?.length) || state.laser.length % 6 || !Array.isArray(state.pieces) || !state.pieces.length) return false;
  return state.pieces.every((piece) => {
    const count = piece.positions?.length / 3;
    return Number.isInteger(count) && count >= 4 && Number.isInteger(piece.id) && Number.isInteger(piece.meshVersion) &&
      typeof piece.printed === 'boolean' && Number.isFinite(piece.radius) && piece.radius > 0 &&
      vector(piece.positions, count * 3) && vector(piece.normals, count * 3) && vector(piece.uv, count * 2) &&
      vector(piece.index, piece.index?.length) && piece.index.length > 0 && piece.index.length % 3 === 0 &&
      piece.index.every((index) => Number.isInteger(index) && index >= 0 && index < count);
  });
}

export function validateRecording(data) {
  if (data?.version !== 1 || data.coordinates !== 'teleop-z-up-wxyz' || !assetVersion(data.modelVersion) || !Array.isArray(data.frames) || data.frames.length < 2 || !canRecordScene(data.scene) || ![data.scene, ...(data.scene === 'A01_basic' ? ['A01_basic_hand'] : [])].includes(data.model)) throw new Error('演示文件格式或场景不正确。');
  const shipping = data.scene === shippingLabel;
  if (shipping) {
    const { metadata, metadataVersion, physicsVersion, teleop } = data.sceneParameters ?? {};
    const paper = metadata?.shipping?.paper;
    if (!assetVersion(metadataVersion) || !assetVersion(physicsVersion) || !vector(paper?.position, 3) ||
        !vector(paper?.size, 2) || !Number.isFinite(paper?.yaw) || !['relative', 'absolute'].includes(teleop?.mode) ||
        !Number.isFinite(teleop.scale)) throw new Error('制作快递标签录制缺少场景参数。');
  }
  const first = data.frames[0];
  const shapes = { poses: first.poses?.length, qpos: first.qpos?.length, skins: first.skins?.map((skin) => skin.length) };
  if (!shapes.poses || shapes.poses % 7 || !shapes.qpos || !shapes.skins || shapes.skins.some((length) => !length || length % 3) || first.t !== 0) throw new Error('演示缺少完整的场景状态。');
  let previous = -1;
  const pose = (value) => value === null || vector(value, 7) && Math.hypot(value[3], value[4], value[5], value[6]) > 0.5;
  for (const frame of data.frames) {
    if (!Number.isFinite(frame.t) || frame.t <= previous || !vector(frame.poses, shapes.poses) || !vector(frame.qpos, shapes.qpos) || frame.skins?.length !== shapes.skins.length || !frame.skins.every((skin, i) => vector(skin, shapes.skins[i])) || !Number.isFinite(frame.status?.time) || data.scene === 'A03_parcel' && !Number.isFinite(frame.status.beltSpeed) || !pose(frame.head) || frame.controllers?.length !== 2 || !frame.controllers.every(pose) || !!frame.field !== !!first.field || frame.field && (!Number.isInteger(frame.field.geom) || frame.field.geom < 0 || frame.field.geom !== first.field.geom || !first.field.values.length || !vector(frame.field.values, first.field.values.length))) throw new Error('演示包含缺失、重复或损坏的轨迹帧。');
    if (shipping && !validShippingState(frame.status.shipping)) throw new Error('录制缺少面单网格、剪刀或扫码枪状态。');
    for (let i = 0; i < shapes.poses; i += 7) if (Math.hypot(frame.poses[i + 3], frame.poses[i + 4], frame.poses[i + 5], frame.poses[i + 6]) < 0.5) throw new Error('演示包含无效的物体姿态。');
    previous = frame.t;
  }
  if (previous <= 0 || previous > 600) throw new Error('演示时长必须介于 0 至 600 秒之间。');
  return data;
}

export function serializeRecording(data) {
  const parameters = data.sceneParameters ? new WeakSet([data.sceneParameters]) : null;
  return JSON.stringify(data, function (key, value) {
    if (ArrayBuffer.isView(value)) value = Array.from(value);
    if (parameters?.has(this)) {
      if (value && typeof value === 'object') parameters.add(value);
      return value;
    }
    return typeof value === 'number' && key !== 't' && key !== 'time' ? Number(value.toFixed(6)) : value;
  });
}

export function createSampler(data) {
  const frames = data.frames;
  const first = frames[0];
  const result = { poses: new Float32Array(first.poses.length), qpos: new Float32Array(first.qpos.length), skins: first.skins.map((skin) => new Float32Array(skin.length)), field: first.field ? { geom: first.field.geom, values: new Float32Array(first.field.values.length) } : null, controllers: [null, null], head: null, status: first.status };
  const controllerPoses = [new Float32Array(7), new Float32Array(7)], headPose = new Float32Array(7);
  const qa = new Quaternion(), qb = new Quaternion();
  let index = 0;
  function blendArray(a, b, t, target) { for (let i = 0; i < a.length; i++) target[i] = a[i] + (b[i] - a[i]) * t; }
  function blendPose(a, b, t, target, offset = 0) {
    for (let i = 0; i < 3; i++) target[offset + i] = a[offset + i] + (b[offset + i] - a[offset + i]) * t;
    qa.set(a[offset + 4], a[offset + 5], a[offset + 6], a[offset + 3]).normalize();
    qb.set(b[offset + 4], b[offset + 5], b[offset + 6], b[offset + 3]).normalize();
    qa.slerp(qb, t);
    target[offset + 3] = qa.w; target[offset + 4] = qa.x; target[offset + 5] = qa.y; target[offset + 6] = qa.z;
  }
  return {
    duration: frames.at(-1).t,
    sample(time, trackingOnly = false) {
      if (time < frames[index].t) {
        let low = 0, high = index;
        while (low < high) {
          const middle = Math.ceil((low + high) / 2);
          if (frames[middle].t <= time) low = middle; else high = middle - 1;
        }
        index = low;
      }
      while (index + 1 < frames.length && frames[index + 1].t <= time) index++;
      const a = frames[index], b = frames[Math.min(index + 1, frames.length - 1)];
      const t = a === b ? 0 : Math.max(0, Math.min(1, (time - a.t) / (b.t - a.t)));
      if (!trackingOnly) {
        for (let i = 0; i < result.poses.length; i += 7) blendPose(a.poses, b.poses, t, result.poses, i);
        blendArray(a.qpos, b.qpos, t, result.qpos);
        result.skins.forEach((skin, i) => blendArray(a.skins[i], b.skins[i], t, skin));
        if (result.field) blendArray(a.field.values, b.field.values, t, result.field.values);
      }
      const sameOrigin = a.origin === b.origin;
      result.origin = a.origin;
      result.head = sameOrigin && a.head && b.head ? (blendPose(a.head, b.head, t, headPose), headPose) : a.head;
      for (let side = 0; side < 2; side++) result.controllers[side] = sameOrigin && a.controllers?.[side] && b.controllers?.[side] ? (blendPose(a.controllers[side], b.controllers[side], t, controllerPoses[side]), controllerPoses[side]) : a.controllers?.[side] ?? null;
      result.status = a.status;
      return result;
    },
  };
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = async ({ data: { url, scene, recording: capture } }) => {
    try {
      if (capture) {
        validateRecording(capture);
        const stream = new Blob([serializeRecording(capture)]).stream().pipeThrough(new CompressionStream('gzip'));
        self.postMessage({ type: 'saved', blob: await new Response(stream).blob() });
        return;
      }
      const response = await fetch(url);
      if (!response.ok) throw new Error('XR 演示加载失败，请稍后重试。');
      const total = Number(response.headers.get('Content-Length')) || 0;
      let loaded = 0;
      const progress = (done) => self.postMessage({ type: 'progress', loaded, total: total || loaded, done });
      progress(false);
      const stream = response.body.pipeThrough(new TransformStream({ transform(bytes, controller) { loaded += bytes.byteLength; progress(false); controller.enqueue(bytes); } })).pipeThrough(new DecompressionStream('gzip'));
      const recording = validateRecording(await new Response(stream).json());
      if (recording.scene !== scene) throw new Error('演示与当前场景不匹配。');
      const first = recording.frames[0];
      const stride = first.poses.length + first.qpos.length + first.skins.reduce((sum, skin) => sum + skin.length, 0) + (first.field?.values.length || 0);
      const values = new Float32Array(stride * recording.frames.length);
      let offset = 0;
      const pack = (source) => {
        const target = values.subarray(offset, offset + source.length);
        target.set(source); offset += source.length;
        return target;
      };
      for (const frame of recording.frames) {
        frame.poses = pack(frame.poses); frame.qpos = pack(frame.qpos);
        frame.skins = frame.skins.map(pack);
        if (frame.field) frame.field.values = pack(frame.field.values);
        if (recording.scene === shippingLabel) frame.status.shipping.revision = `recorded-${frame.status.shipping.revision}`;
      }
      progress(true);
      self.postMessage({ type: 'loaded', recording }, [values.buffer]);
    } catch (error) { self.postMessage({ type: 'error', message: error.message }); }
  };
}
