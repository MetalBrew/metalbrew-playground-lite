import { msg } from '../../language.js';
import { handFrameSize } from './hand-skeleton.js';
import { skeletonWidth } from './skeleton.js';

export function decodeTrack(bytes, jointCount) {
  const data = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
  const [version, rate, frames, count] = data;
  const end = 4 + frames * count;
  const skeletonEnd = end + frames * skeletonWidth;
  if ((version !== 2 && version !== 3) || !Number.isFinite(rate) || rate <= 0 || !Number.isInteger(frames) || frames <= 0 ||
      count !== jointCount || data.length !== skeletonEnd + (version === 3 ? frames * handFrameSize : 0) || !data.every(Number.isFinite)) {
    throw new Error(msg.video.invalidData);
  }
  return { rate, frames, angles: data.subarray(4, end), projected: data.subarray(end, skeletonEnd), projectedHands: version === 3 ? data.subarray(skeletonEnd) : null };
}

export function encodeTrack({ rate, angles, projected, projectedHands }) {
  const frames = projected.length / skeletonWidth;
  const end = 4 + angles.length + projected.length;
  const data = new Float32Array(end + (projectedHands?.length ?? 0));
  data.set([projectedHands ? 3 : 2, rate, frames, angles.length / frames]);
  data.set(angles, 4);
  data.set(projected, 4 + angles.length);
  if (projectedHands) data.set(projectedHands, end);
  return new Uint8Array(data.buffer);
}
