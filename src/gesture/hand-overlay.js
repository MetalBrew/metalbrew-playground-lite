import { drawSkeleton, skeletonColors } from '../skeleton-overlay.js';
import { fingerChains as fingers } from './landmarks.js';

const palette = [skeletonColors[2], ...Array(4).fill(skeletonColors[1])];
const edges = [[0, 5, 9, 13, 17, 0], ...fingers].flatMap((chain, color) =>
  chain.slice(1).map((joint, i) => [chain[i], joint, color ? palette[color - 1] : skeletonColors[0]]));
edges.push([0, 1, palette[0]]);

export function bindHandOverlay(canvas, video) {
  const context = canvas.getContext('2d');

  return function draw(landmarks) {
    const { videoWidth: width, videoHeight: height } = video;
    if (width && height) {
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
    }
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (!landmarks || !width || !height) return;
    const points = landmarks.map(({ x, y }) => [x * width, y * height]);
    const scale = Math.max(1.5, Math.min(width / 180, height / 130));
    const bones = edges.map(([a, b, color]) => ({ a: points[a], b: points[b], color }));
    const joints = [
      { point: points[0], color: skeletonColors[0] },
      ...fingers.flatMap((finger, i) => finger.map((joint, j) => ({ point: points[joint], color: palette[i], tip: j === 3 }))),
    ];
    drawSkeleton(context, scale, bones, joints);
  };
}
