import { msg } from '../locales/index.js';
import { Quaternion } from 'three';

import { assetVersion, vector } from './recording-format.js';
import parcel from '../scenes/A03_parcel/recording.js';
import shippingLabel from '../scenes/A08_shipping_label/recording.js';

const recordingSpecs = {
  A01_basic: { models: ['A01_basic', 'A01_basic/hand'] },
  A03_parcel: parcel,
  A05_popcorn: {},
  A06_engraving: {},
  A07_tangram: {},
  A08_shipping_label: shippingLabel,
  A10_thermos_filling: {},
  A11_supermarket: {},
  A12_coffee: {},
  A13_printing: {},
};

export const sceneRecording = (sceneId) => Object.hasOwn(recordingSpecs, sceneId) ? recordingSpecs[sceneId] : null;
export const canRecordScene = (sceneId) => Boolean(sceneRecording(sceneId));

export function validateRecording(data) {
  const spec = sceneRecording(data?.scene);
  if (data?.version !== 1 || data.coordinates !== 'teleop-z-up-wxyz' || !assetVersion(data.modelVersion) || !Array.isArray(data.frames) || data.frames.length < 2 || !spec || !(spec.models ?? [data.scene]).includes(data.model)) throw new Error(msg.trajectory.format);
  spec.validate?.(data);
  const first = data.frames[0];
  const shapes = { poses: first.poses?.length, qpos: first.qpos?.length, skins: first.skins?.map((skin) => skin.length) };
  if (!shapes.poses || shapes.poses % 7 || !shapes.qpos || !shapes.skins || shapes.skins.some((length) => !length || length % 3) || first.t !== 0) throw new Error(msg.trajectory.state);
  let previous = -1;
  const pose = (value) => value === null || vector(value, 7) && Math.hypot(value[3], value[4], value[5], value[6]) > 0.5;
  for (const frame of data.frames) {
    if (!Number.isFinite(frame.t) || frame.t <= previous || !vector(frame.poses, shapes.poses) || !vector(frame.qpos, shapes.qpos) || frame.skins?.length !== shapes.skins.length || !frame.skins.every((skin, i) => vector(skin, shapes.skins[i])) || !Number.isFinite(frame.status?.time) || !pose(frame.head) || frame.controllers?.length !== 2 || !frame.controllers.every(pose) || !!frame.field !== !!first.field || frame.field && (!Number.isInteger(frame.field.geom) || frame.field.geom < 0 || frame.field.geom !== first.field.geom || !first.field.values.length || !vector(frame.field.values, first.field.values.length))) throw new Error(msg.trajectory.frames);
    spec.validateFrame?.(frame);
    for (let i = 0; i < shapes.poses; i += 7) if (Math.hypot(frame.poses[i + 3], frame.poses[i + 4], frame.poses[i + 5], frame.poses[i + 6]) < 0.5) throw new Error(msg.trajectory.pose);
    previous = frame.t;
  }
  if (previous <= 0 || previous > 600) throw new Error(msg.trajectory.duration);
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
      if (!response.ok) throw new Error(msg.trajectory.failed);
      const total = Number(response.headers.get('Content-Length')) || 0;
      let loaded = 0;
      const progress = (done) => self.postMessage({ type: 'progress', loaded, total: total || loaded, done });
      progress(false);
      const stream = response.body.pipeThrough(new TransformStream({ transform(bytes, controller) { loaded += bytes.byteLength; progress(false); controller.enqueue(bytes); } })).pipeThrough(new DecompressionStream('gzip'));
      const recording = validateRecording(await new Response(stream).json());
      if (recording.scene !== scene) throw new Error(msg.trajectory.mismatch);
      const first = recording.frames[0];
      const stride = first.poses.length + first.qpos.length + first.skins.reduce((sum, skin) => sum + skin.length, 0) + (first.field?.values.length || 0);
      const values = new Float32Array(stride * recording.frames.length);
      let offset = 0;
      const pack = (source) => {
        const target = values.subarray(offset, offset + source.length);
        target.set(source); offset += source.length;
        return target;
      };
      const spec = sceneRecording(recording.scene);
      for (const frame of recording.frames) {
        frame.poses = pack(frame.poses); frame.qpos = pack(frame.qpos);
        frame.skins = frame.skins.map(pack);
        if (frame.field) frame.field.values = pack(frame.field.values);
        spec.prepareReplay?.(frame);
      }
      progress(true);
      self.postMessage({ type: 'loaded', recording }, [values.buffer]);
    } catch (error) { self.postMessage({ type: 'error', message: error.message }); }
  };
}
