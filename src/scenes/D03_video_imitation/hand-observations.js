import { handLandmarkGeometry } from '../../gesture/tracking.js';
import { fingerChains } from '../../gesture/landmarks.js';
import { constrainHand, estimateFingerLengths } from './hand-anatomy.js';
import { alignHandDepth, interpolateHand, reconstructHandDepth } from './hand-depth.js';
import {
  handConfidence,
  handFrameSize,
  handLandmarkCount,
  handObservationSize,
  wristIndices,
} from './hand-skeleton.js';

const maxSpan = 5;
const landmarkGroups = [[0, 1, 5, 9, 13, 17], ...fingerChains.map((chain) => chain.slice(1))].map((group) =>
  group.flatMap((joint) => [1 + joint * 3, 2 + joint * 3, 3 + joint * 3]),
);
const groupError = (points, error) => (points.reduce((sum, i) => sum + error(i) ** 2, 0) * 3) / points.length;
const landmarksAt = (frames, offset) => frames.subarray(offset + 1, offset + handObservationSize);

function carryHandPose(frames, anchors, interpolated, count, side) {
  const offsetAt = (frame) => frame * handFrameSize + side * handObservationSize;
  const scaleAt = (frame) => (frame * 2 + side) * 3 + 2;
  let previous = -1;
  const fill = (start, end, from, to) => {
    for (let frame = start; frame < end; frame++) {
      const offset = offsetAt(frame),
        a = offsetAt(from),
        b = offsetAt(to);
      const t = from === to ? 0 : (frame - from) / (to - from);
      const blend = t * t * (3 - 2 * t);
      frames[offset] = 0.55 * Math.min(frames[a], frames[b]);
      anchors[scaleAt(frame)] =
        anchors[scaleAt(from)] + (anchors[scaleAt(to)] - anchors[scaleAt(from)]) * blend;
      interpolated[frame * 2 + side] = 2;
      const points = landmarksAt(frames, offset);
      if (from === to) points.set(landmarksAt(frames, a));
      else {
        interpolateHand(points, landmarksAt(frames, a), landmarksAt(frames, b), blend);
        constrainHand(points, side);
      }
    }
  };
  for (let frame = 0; frame < count; frame++) {
    if (!frames[offsetAt(frame)]) continue;
    fill(previous + 1, frame, previous < 0 ? frame : previous, frame);
    previous = frame;
  }
  if (previous >= 0) fill(previous + 1, count, previous, previous);
}

function stabilizeHand(frames, anchors, wrists, count, side, aspect) {
  const samples = frames.slice(),
    origins = anchors.slice();
  const offsetAt = (frame) => frame * handFrameSize + side * handObservationSize;
  const anchorAt = (frame) => (frame * 2 + side) * 3;
  for (let frame = 0; frame < count; frame++) {
    const offset = offsetAt(frame),
      origin = anchorAt(frame),
      score = samples[offset];
    if (!score) continue;
    const neighbors = [];
    for (const direction of [-1, 1])
      for (let step = 1; step <= 3; step++) {
        const i = frame + direction * step,
          sample = offsetAt(i);
        if (i < 0 || i >= count || !samples[sample]) break;
        neighbors.push({
          sample,
          origin: anchorAt(i),
          weight: samples[sample] ** 2 * Math.exp(-0.22 * step ** 2),
        });
      }
    const weight = score ** 2;
    for (const points of landmarkGroups) {
      const weights = neighbors.map(({ sample, weight }) => {
        const change = groupError(points, (i) => samples[sample + i] - samples[offset + i]);
        return weight * Math.exp(-change / 0.22 ** 2);
      });
      const total = weight + weights.reduce((sum, value) => sum + value, 0);
      for (const i of points) {
        frames[offset + i] =
          (weight * samples[offset + i] +
            neighbors.reduce((sum, { sample }, j) => sum + weights[j] * samples[sample + i], 0)) /
          total;
      }
    }
    const originWeights = neighbors.map(({ origin: i, weight }) => {
      const speed = Math.hypot(origins[i] - origins[origin], (origins[i + 1] - origins[origin + 1]) * aspect);
      const scaleChange = origins[i + 2] - origins[origin + 2];
      return (
        weight * Math.exp(-(speed ** 2 + scaleChange ** 2) / Math.max(0.008, origins[origin + 2] * 0.4) ** 2)
      );
    });
    const total = weight + originWeights.reduce((sum, value) => sum + value, 0);
    for (let axis = 0; axis < 3; axis++) {
      const change = neighbors.reduce(
        (sum, { origin: i }, j) => sum + originWeights[j] * (origins[i + axis] - origins[origin + axis]),
        0,
      );
      anchors[origin + axis] = origins[origin + axis] + change / total;
    }
    const wristError = (values) =>
      Math.hypot(values[origin] - wrists[origin], (values[origin + 1] - wrists[origin + 1]) * aspect);
    if (wrists[origin + 2] >= 0.45 && wristError(anchors) > Math.max(0.022, wristError(origins))) {
      anchors[origin] = origins[origin];
      anchors[origin + 1] = origins[origin + 1];
    }
  }
}

export function createHandObservations(count, mirrored) {
  const frames = new Float32Array(count * handFrameSize);
  const anchors = new Float32Array(count * 2 * 3);
  const wrists = new Float32Array(anchors.length);
  const interpolated = new Uint8Array(count * 2);
  const opposite = new Uint8Array(count * 2);
  const nativeDepth = new Array(count * 2);
  let aspect;
  function add(frame, detections, body, width, height) {
    aspect = height / width;
    const point = (index) => [body[index * 3], body[index * 3 + 1], body[index * 3 + 2]];
    wristIndices.forEach((index, side) => wrists.set(point(index), (frame * 2 + side) * 3));
    const distance = ([x, y], [a, b]) => Math.hypot(x - a, (y - b) * aspect);
    const shoulders = distance(point(5), point(6));
    const candidates = detections.flatMap((hand) => {
      const landmarks = mirrored ? hand.landmarks.map((p) => ({ ...p, x: 1 - p.x })) : hand.landmarks;
      const wrist = landmarks[0];
      return landmarks.length === handLandmarkCount &&
        Number.isFinite(hand.score) &&
        landmarks.every(({ x, y, z }) => [x, y, z].every(Number.isFinite))
        ? [{ ...hand, landmarks, wrist: [wrist.x, wrist.y] }]
        : [];
    });
    const xy = ({ x, y }) => [x, y];
    const wrongSide = ({ handedness }, side) =>
      (handedness === 'left' || handedness === 'right') &&
      (handedness === 'right') !== (mirrored ? side === 0 : side === 1);
    const duplicate = (a, b) => {
      const span = Math.min(...[a, b].map(({ landmarks }) => distance(xy(landmarks[0]), xy(landmarks[9]))));
      return [0, 5, 9, 17].every(
        (joint) => distance(xy(a.landmarks[joint]), xy(b.landmarks[joint])) < Math.max(0.006, 0.33 * span),
      );
    };
    const costs = wristIndices.map((index, side) => {
      const wrist = point(index),
        elbow = point(index - 2);
      const radius = Math.max(0.024, shoulders * 0.33, distance(wrist, elbow) * 0.55);
      return candidates.map((hand) => {
        const palmSpan = distance(hand.wrist, xy(hand.landmarks[9]));
        const error = distance(hand.wrist, wrist) / Math.min(0.06, radius, Math.max(0.022, palmSpan * 0.9));
        return wrist[2] >= 0.22 && error < 1
          ? error +
              (1 - hand.score) * 0.18 +
              (hand.side === side ? 0 : 0.08) +
              (wrongSide(hand, side) ? 0.2 : 0)
          : Infinity;
      });
    });
    let match = [-1, -1],
      cost = 2.2;
    for (let left = -1; left < candidates.length; left++)
      for (let right = -1; right < candidates.length; right++) {
        if (left >= 0 && right >= 0 && (left === right || duplicate(candidates[left], candidates[right])))
          continue;
        const value = (left < 0 ? 1.1 : costs[0][left]) + (right < 0 ? 1.1 : costs[1][right]);
        if (value < cost) {
          match = [left, right];
          cost = value;
        }
      }
    for (const [side, index] of match.entries()) {
      const hand = candidates[index];
      if (!hand) continue;
      const geometry = handLandmarkGeometry(hand, width, height);
      if (!geometry) continue;
      const offset = frame * handFrameSize + side * handObservationSize;
      const wrist = geometry.points[0];
      const scale = Math.max(geometry.palm.along.length(), geometry.palm.across.length());
      if (scale < 0.018) continue;
      frames[offset] = hand.score;
      opposite[frame * 2 + side] = wrongSide(hand, side);
      anchors.set([...hand.wrist, scale], (frame * 2 + side) * 3);
      for (const [i, p] of geometry.points.entries()) {
        frames.set(
          [((p.z - wrist.z) * geometry.depthGain) / scale, (wrist.x - p.x) / scale, (p.y - wrist.y) / scale],
          offset + 1 + i * 3,
        );
      }
      const points = landmarksAt(frames, offset);
      const native = alignHandDepth(points, hand.worldLandmarks, mirrored);
      if (native) nativeDepth[frame * 2 + side] = native;
    }
  }
  function finish() {
    const projected = new Float32Array(frames.length);
    let observed = false;
    for (let side = 0; side < 2; side++) {
      const offsetAt = (frame) => frame * handFrameSize + side * handObservationSize;
      const anchorAt = (frame) => (frame * 2 + side) * 3;
      const rejected = [];
      let trusted = -1;
      for (let frame = 0; frame < count; frame++) {
        const offset = offsetAt(frame);
        if (frames[offset] >= handConfidence) {
          trusted = frame;
          continue;
        }
        if (!frames[offset]) continue;
        let after = frame + 1;
        while (after < count && after - frame <= maxSpan && frames[offsetAt(after)] < handConfidence) after++;
        if (trusted < 0 || after >= count || after - trusted > maxSpan) continue;
        const start = offsetAt(trusted),
          end = offsetAt(after),
          t = (frame - trusted) / (after - trusted);
        const expected = (a, b) => a + (b - a) * t;
        const neighbors = [frame - 1, frame + 1].filter((i) => frames[offsetAt(i)]);
        const isolated = landmarkGroups.some((points) => {
          const error = groupError(
            points,
            (i) => frames[offset + i] - expected(frames[start + i], frames[end + i]),
          );
          const movement = groupError(points, (i) => frames[end + i] - frames[start + i]);
          const peak = neighbors.some((neighbor) => {
            const near = offsetAt(neighbor),
              outer = offsetAt(2 * neighbor - frame);
            if (!frames[outer]) return false;
            const extent = groupError(points, (i) => frames[offset + i] - frames[outer + i]);
            const alignment =
              (points.reduce(
                (sum, i) =>
                  sum + (frames[near + i] - frames[outer + i]) * (frames[offset + i] - frames[outer + i]),
                0,
              ) *
                3) /
              points.length;
            return extent > error && alignment > 0.25 * extent;
          });
          return (
            !peak &&
            error > 0.36 ** 2 + movement * 0.25 &&
            neighbors.every(
              (neighbor) =>
                groupError(points, (i) => frames[offset + i] - frames[offsetAt(neighbor) + i]) > error * 0.36,
            )
          );
        });
        const anchor = anchorAt(frame),
          a = anchorAt(trusted),
          b = anchorAt(after);
        const drift = Math.hypot(
          anchors[anchor] - expected(anchors[a], anchors[b]),
          (anchors[anchor + 1] - expected(anchors[a + 1], anchors[b + 1])) * aspect,
        );
        const span = expected(anchors[a + 2], anchors[b + 2]);
        const wristJump =
          drift > 0.85 * span &&
          neighbors.every((neighbor) => {
            const i = anchorAt(neighbor);
            return (
              Math.hypot(anchors[anchor] - anchors[i], (anchors[anchor + 1] - anchors[i + 1]) * aspect) >
              0.8 * drift
            );
          });
        if (isolated || wristJump) rejected.push(offset);
      }
      for (const offset of rejected) frames[offset] = 0;
      reconstructHandDepth(frames, count, side, opposite, nativeDepth);
      let prior = -1;
      for (let frame = 0; frame < count; frame++) {
        const offset = offsetAt(frame);
        if (!frames[offset]) continue;
        const span = frame - prior;
        if (prior >= 0 && span <= maxSpan)
          for (let gap = 1; gap < span; gap++) {
            const index = offsetAt(prior + gap),
              from = offsetAt(prior);
            if (frames[index]) continue;
            const a = anchorAt(prior),
              b = anchorAt(frame),
              target = anchorAt(prior + gap);
            for (let i = 0; i < 3; i++)
              anchors[target + i] = anchors[a + i] + ((anchors[b + i] - anchors[a + i]) * gap) / span;
            const drift = Math.hypot(
              anchors[target] - wrists[target],
              (anchors[target + 1] - wrists[target + 1]) * aspect,
            );
            if (wrists[target + 2] > 0 && drift > Math.min(0.06, Math.max(0.022, anchors[target + 2])))
              continue;
            frames[index] = 0.9 * Math.min(frames[from], frames[offset]);
            interpolated[(prior + gap) * 2 + side] = 1;
            interpolateHand(
              landmarksAt(frames, index),
              landmarksAt(frames, from),
              landmarksAt(frames, offset),
              gap / span,
            );
          }
        prior = frame;
      }
      stabilizeHand(frames, anchors, wrists, count, side, aspect);
      const imagePoints = frames.slice();
      const lengths = estimateFingerLengths(frames, side);
      for (let frame = 0; frame < count; frame++) {
        const offset = offsetAt(frame);
        if (frames[offset])
          constrainHand(frames.subarray(offset + 1, offset + handObservationSize), side, lengths);
      }
      carryHandPose(frames, anchors, interpolated, count, side);
      for (let frame = 0; frame < count; frame++) {
        const offset = offsetAt(frame);
        if (!frames[offset]) continue;
        observed = true;
        const anchor = anchorAt(frame),
          scale = anchors[anchor + 2];
        const gap = interpolated[frame * 2 + side],
          inferred = gap === 2;
        const points = frames.subarray(offset + 1, offset + handObservationSize);
        const image = inferred ? points : imagePoints.subarray(offset + 1, offset + handObservationSize);
        const x = inferred ? 0 : anchors[anchor],
          y = inferred ? 0 : anchors[anchor + 1];
        projected[offset] = inferred
          ? -frames[offset]
          : gap
            ? Math.min(frames[offset], handConfidence - 0.01)
            : frames[offset];
        for (let i = 0; i < points.length; i += 3) {
          projected.set(
            [x + image[i + 1] * scale, y - (image[i + 2] * scale) / aspect, -points[i] * scale],
            offset + 1 + i,
          );
        }
      }
    }
    return observed ? { frames, projected } : null;
  }
  return { add, finish };
}
