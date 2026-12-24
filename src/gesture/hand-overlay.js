import { drawSkeleton, skeletonColors } from '../vision/skeleton-overlay.js';
import { fingerChains as fingers, palmChain } from './landmarks.js';

const palette = [skeletonColors[2], ...Array(4).fill(skeletonColors[1])];
const edges = [palmChain, ...fingers].flatMap((chain, color) =>
  chain.slice(1).map((joint, i) => [chain[i], joint, color ? palette[color - 1] : skeletonColors[0]]),
);
edges.push([0, 1, palette[0]]);

export function bindHandOverlay(canvas, clipToPicture) {
  const context = canvas.getContext('2d');

  return function draw(landmarks, picture, width, height, stroke) {
    const pixelRatio = window.devicePixelRatio;
    const pixelWidth = Math.ceil(width * pixelRatio),
      pixelHeight = Math.ceil(height * pixelRatio);
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    context.resetTransform();
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (!landmarks || !picture) return;
    context.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
    context.save();
    if (clipToPicture) {
      context.beginPath();
      context.rect(picture.x, picture.y, picture.width, picture.height);
      context.clip();
    }
    const points = landmarks.map(({ x, y }) => [
      picture.x + x * picture.width,
      picture.y + y * picture.height,
    ]);
    const bones = edges.map(([a, b, color]) => ({ a: points[a], b: points[b], color }));
    const joints = [
      { point: points[0], color: skeletonColors[0] },
      ...fingers.flatMap((finger, i) =>
        finger.map((joint, j) => ({ point: points[joint], color: palette[i], tip: j === 3 })),
      ),
    ];
    drawSkeleton(context, stroke, bones, joints);
    context.restore();
  };
}
