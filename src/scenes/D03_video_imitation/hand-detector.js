import { msg } from '../../locales/index.js';
import { wristIndices } from './hand-skeleton.js';

function handRegions(body, width, height, mirrored) {
  const point = (i) => [
    (mirrored ? 1 - body[i * 3] : body[i * 3]) * width,
    body[i * 3 + 1] * height,
    body[i * 3 + 2],
  ];
  const [lx, ly] = point(5),
    [rx, ry] = point(6);
  const shoulder = Math.hypot(lx - rx, ly - ry);
  return wristIndices.map((index) => {
    const [x, y, confidence] = point(index),
      [ex, ey] = point(index - 2);
    if (confidence < 0.22) return null;
    const extent = Math.max(Math.min(width, height) * 0.1, shoulder * 0.36, Math.hypot(x - ex, y - ey) * 0.7);
    const cx = x + 0.2 * (x - ex),
      cy = y + 0.2 * (y - ey);
    const left = Math.max(0, Math.floor(cx - extent)),
      top = Math.max(0, Math.floor(cy - extent));
    const right = Math.min(width, Math.ceil(cx + extent)),
      bottom = Math.min(height, Math.ceil(cy + extent));
    return right - left >= 16 && bottom - top >= 16 ? [left, top, right - left, bottom - top] : null;
  });
}

export function createWristCrops(mirrored, canvases) {
  const contexts = canvases.map((canvas) => canvas.getContext('2d', { alpha: false }));
  if (contexts.some((context) => !context)) throw new Error(msg.imitation.handFrame);
  return async (image, pose, infer) => {
    const { width, height } = image;
    const regions = handRegions(pose, width, height, mirrored);
    const hands = await Promise.all(
      regions.map(async (region, side) => {
        if (!region) return [];
        const [x, y, w, h] = region;
        const canvas = canvases[side];
        const scale = Math.min(2, 384 / Math.max(w, h));
        const drawWidth = Math.round(w * scale),
          drawHeight = Math.round(h * scale);
        if (canvas.width !== drawWidth) canvas.width = drawWidth;
        if (canvas.height !== drawHeight) canvas.height = drawHeight;
        contexts[side].drawImage(image, x, y, w, h, 0, 0, drawWidth, drawHeight);
        return (await infer(canvas, side)).map((hand) => ({
          ...hand,
          side,
          imageDepthScale: hand.worldLandmarks ? w / width : undefined,
          landmarks: hand.landmarks.map((p) => ({
            x: (x + p.x * w) / width,
            y: (y + p.y * h) / height,
            z: p.z,
          })),
        }));
      }),
    );
    return hands.flat();
  };
}
