import { handFrameSize, handObservationSize } from './hand-skeleton.js';

const modelWrists = [13, 16];
const upperBody = [0, 8, 10, 9, 11, 12, modelWrists[0], 14, 15, modelWrists[1]];
const confidence = [[11, 12], [5, 6], [1, 2], [0], [5], [7], [9], [6], [8], [10]];
const poseWidth = 17 * 3;
export const skeletonWidth = upperBody.length * 3;

export function projectSkeleton(xy, xyz, aspect, handPoints) {
  const frames = xy.length / poseWidth;
  const projected = new Float32Array(frames * skeletonWidth);
  const projectedHands = handPoints?.slice();
  const centers = new Float32Array(frames * 2),
    scales = [];
  let previous = -1;
  for (let i = 0; i < frames; i++) {
    const p = i * poseWidth;
    const width = Math.hypot(xy[p + 15] - xy[p + 18], (xy[p + 16] - xy[p + 19]) / aspect);
    const modelWidth = Math.hypot(xyz[p + 33] - xyz[p + 42], xyz[p + 34] - xyz[p + 43]);
    if (Math.min(xy[p + 17], xy[p + 20]) < 0.3 || width < 0.005 || modelWidth < 0.01) continue;
    scales.push(width / modelWidth);
    const x = (xy[p + 15] + xy[p + 18]) / 2,
      y = (xy[p + 16] + xy[p + 19]) / 2;
    for (let j = previous + 1; j <= i; j++) {
      const t = previous < 0 ? 1 : (j - previous) / (i - previous);
      centers[j * 2] = previous < 0 ? x : centers[previous * 2] * (1 - t) + x * t;
      centers[j * 2 + 1] = previous < 0 ? y : centers[previous * 2 + 1] * (1 - t) + y * t;
    }
    previous = i;
  }
  const x = previous < 0 ? 0.5 : centers[previous * 2],
    y = previous < 0 ? 0.5 : centers[previous * 2 + 1];
  for (let i = previous + 1; i < frames; i++) centers.set([x, y], i * 2);
  const scale = scales.sort((a, b) => a - b)[Math.floor(scales.length / 2)] ?? 0.5;
  for (let i = 0; i < frames; i++) {
    const p = i * poseWidth;
    const x = (xyz[p + 33] + xyz[p + 42]) / 2,
      y = (xyz[p + 34] + xyz[p + 43]) / 2;
    upperBody.forEach((joint, j) => {
      const a = p + joint * 3,
        b = i * skeletonWidth + j * 3;
      projected[b] = centers[i * 2] + (xyz[a] - x) * scale;
      projected[b + 1] = centers[i * 2 + 1] + (xyz[a + 1] - y) * scale * aspect;
      projected[b + 2] = Math.min(...confidence[j].map((point) => xy[p + point * 3 + 2]));
    });
    if (projectedHands)
      for (const [side, wrist] of modelWrists.entries()) {
        const offset = i * handFrameSize + side * handObservationSize;
        if (!projectedHands[offset]) continue;
        const depth = (xyz[p + wrist * 3 + 2] - xyz[p + 26]) * scale;
        const bodyOffset = i * skeletonWidth + upperBody.indexOf(wrist) * 3;
        for (let point = offset + 1; point < offset + handObservationSize; point += 3) {
          if (projectedHands[offset] < 0) {
            projectedHands[point] += projected[bodyOffset];
            projectedHands[point + 1] += projected[bodyOffset + 1];
          }
          projectedHands[point + 2] += depth;
        }
      }
  }
  return { projected, projectedHands };
}
