import { fingerChains, palmChain } from '../../gesture/landmarks.js';

export const handLandmarkCount = 21;
export const handObservationSize = 1 + handLandmarkCount * 3;
export const handFrameSize = 2 * handObservationSize;
export const wristIndices = [9, 10];
export const handConfidence = 0.78;

export const handEdges = [palmChain, [0, 1], ...fingerChains].flatMap((chain) =>
  chain.slice(1).map((joint, i) => [chain[i], joint]),
);
export const fingertips = new Set(fingerChains.map((chain) => chain.at(-1)));

export function sampleHand(frames, side, index, fraction, width, height) {
  if (!frames) return null;
  const count = frames.length / handFrameSize;
  const offsetAt = (frame) => frame * handFrameSize + side * handObservationSize;
  const current = offsetAt(index),
    next = offsetAt(Math.min(index + 1, count - 1));
  const score = frames[current],
    nextScore = frames[next];
  const visibility = fraction < 0.5 ? score : nextScore;
  if (!visibility) return null;
  const start = score ? current : next,
    end = nextScore ? next : current;
  const read = (offset) =>
    frames[start + offset] + (frames[end + offset] - frames[start + offset]) * fraction;
  const points = Array.from({ length: handLandmarkCount }, (_, i) => {
    const offset = 1 + 3 * i;
    return [read(offset) * width, read(offset + 1) * height, read(offset + 2)];
  });
  return { points, opacity: visibility < handConfidence ? 0.5 : 1 };
}
