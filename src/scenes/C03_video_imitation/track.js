import { skeletonWidth } from './skeleton.js';

export function decodeTrack(bytes, jointCount) {
  const data = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
  const [version, rate, frames, count] = data;
  const end = 4 + frames * count;
  if (version !== 2 || !Number.isFinite(rate) || rate <= 0 || !Number.isInteger(frames) || frames <= 0 ||
      count !== jointCount || data.length !== end + frames * skeletonWidth || !data.every(Number.isFinite)) {
    throw new Error('预生成动作数据格式有误');
  }
  return { rate, frames, angles: data.subarray(4, end), projected: data.subarray(end) };
}

export function encodeTrack({ rate, angles, projected }) {
  const frames = projected.length / skeletonWidth;
  const data = new Float32Array(4 + angles.length + projected.length);
  data.set([2, rate, frames, angles.length / frames]);
  data.set(angles, 4);
  data.set(projected, 4 + angles.length);
  return new Uint8Array(data.buffer);
}
