import { Matrix4, Quaternion, Vector3 } from 'three';
import { fingerChains } from '../../gesture/landmarks.js';
import { liftPalmDepths } from '../../gesture/tracking.js';
import { clamp, cross, difference, dot, unit } from './direction-fit.js';
import { handFrameSize, handObservationSize } from './hand-skeleton.js';

const knuckles = [5, 9, 13, 17];
const maxGap = 5;
const maxBridge = 12;

export function handAxes(points, minimumWidth = 0.15) {
  const along = [0, 1, 2].map(
    (axis) => knuckles.reduce((sum, i) => sum + points[3 * i + axis] / 4, 0) - points[axis],
  );
  const across = difference(points, 15, 51);
  const z = unit(along.map((value) => -value)),
    y = unit(cross(z, across)),
    x = cross(y, z);
  return Math.hypot(...across) > minimumWidth && Math.hypot(...along) > 0.2 && Math.hypot(...y) > 0.5
    ? [x, y, z]
    : null;
}

export function interpolateHand(out, a, b, t) {
  const first = handAxes(a),
    second = handAxes(b);
  if (!first || !second) {
    for (let i = 0; i < out.length; i++) out[i] = a[i] + t * (b[i] - a[i]);
    return;
  }
  const rotation = (axes) =>
    new Quaternion().setFromRotationMatrix(
      new Matrix4().makeBasis(...axes.map((axis) => new Vector3(...axis))),
    );
  const q = rotation(first).slerp(rotation(second), t),
    point = new Vector3();
  for (let i = 0; i < out.length; i += 3) {
    const u = a.subarray(i, i + 3),
      v = b.subarray(i, i + 3);
    const local = first.map((axis, j) => (1 - t) * dot(axis, u) + t * dot(second[j], v));
    point
      .set(...local)
      .applyQuaternion(q)
      .toArray(out, i);
  }
}

function extensionCost(points, axes, side) {
  if (!axes) return 0.5;
  const palm = axes[1].map((x) => (side ? x : -x));
  const along = axes[2].map((x) => -x);
  return (
    fingerChains.slice(1).reduce((sum, chain) => {
      const hinge = unit(cross(along, palm));
      let prior = along,
        cost = 0;
      for (let i = 1; i < chain.length; i++) {
        const direction = unit(difference(points, 3 * chain[i], 3 * chain[i - 1]));
        const bend = Math.atan2(dot(direction, cross(hinge, prior)), dot(prior, direction));
        cost += Math.max(0, -bend - (i === 1 ? 0.55 : 0.35)) ** 2;
        prior = direction;
      }
      return sum + cost;
    }, 0) / 12
  );
}

function depthCandidates(points, side) {
  const measured = { points, axes: handAxes(points, 0.04), cost: 0 };
  const model = liftPalmDepths(points);
  if (!model) return [measured];
  const { depths, preference, strength } = model;
  const frontal = Math.abs(measured.axes?.[1][0] ?? 0);
  const preferred = Math.sign(preference) || 1;
  const make = (sign) => {
    const pose = points.slice(),
      reflect = sign * preferred;
    const baseDepths = knuckles.map((joint, i) => {
      const predicted = points[joint * 3] * reflect;
      return predicted + strength * (depths[i + 1] * sign - predicted);
    });
    const thumb = (baseDepths[0] * 0.65 + baseDepths[1] * 0.35) * 0.6;
    for (const [i, chain] of fingerChains.entries()) {
      const base = chain[0] * 3;
      const baseDepth = i ? baseDepths[i - 1] : points[base] * reflect * (1 - strength) + thumb * strength;
      for (const joint of chain) pose[joint * 3] = baseDepth + reflect * (points[joint * 3] - points[base]);
    }
    const axes = handAxes(pose, 0.04);
    const prior =
      1.3 * frontal ** 8 * (1 - strength) +
      (sign === preferred ? 0 : 0.1 + 0.85 * (1 - strength) + 0.18 * clamp(Math.abs(preference), 0, 1));
    return { points: pose, axes, cost: prior + 0.85 * extensionCost(pose, axes, side) * strength };
  };
  measured.cost = 0.2 * strength + 0.85 * extensionCost(points, measured.axes, side) * strength;
  return [make(preferred), make(-preferred), measured];
}

export function alignHandDepth(points, world, mirrored) {
  if (world?.length !== 21 || !world.every(({ x, y, z }) => [x, y, z].every(Number.isFinite))) return null;
  const wrist = world[0];
  const native = Float32Array.from(
    world.flatMap(({ x, y, z }) => [wrist.z - z, (x - wrist.x) * (mirrored ? -1 : 1), wrist.y - y]),
  );
  if (Math.hypot(...native.subarray(27, 30)) < 0.015) return null;
  let covariance = 0,
    variance = 0;
  for (let i = 0; i < points.length; i += 3) {
    const weight = knuckles.includes(i / 3) ? 3 : 1;
    covariance += weight * (native[i + 1] * points[i + 1] + native[i + 2] * points[i + 2]);
    variance += weight * (native[i + 1] ** 2 + native[i + 2] ** 2);
  }
  const scale = covariance / variance;
  if (!(scale > 0)) return null;
  const residual = Math.sqrt(
    native.reduce((sum, value, i) => sum + (i % 3 ? (value * scale - points[i]) ** 2 : 0), 0) / 21,
  );
  if (!Number.isFinite(residual) || residual > 0.4) return null;
  const pose = points.slice();
  for (let i = 0; i < pose.length; i += 3) pose[i] = native[i] * scale;
  const axes = handAxes(pose, 0.04);
  if (!axes) return null;
  return { points: pose, residual, axes };
}

function transition(a, b, gap) {
  if (!a.axes || !b.axes) return 0.25 / gap;
  const rotation = a.axes.reduce((sum, axis, j) => sum + 1 - clamp(dot(axis, b.axes[j]), -1, 1), 0);
  const angle = Math.acos(clamp(1 - rotation / 2, -1, 1));
  return (0.85 * rotation) / gap + 2 * Math.max(0, angle - 0.8 * gap) ** 2;
}

export function reconstructHandDepth(frames, count, side, opposite, nativeDepth = []) {
  const track = [];
  let skipped = 0;
  const write = () => {
    if (!track.length) return;
    let best = Infinity,
      end = -1,
      choice = 0;
    for (let i = track.length - 1; i >= 0 && track.at(-1).frame - track[i].frame <= maxBridge; i--) {
      const { paths, through } = track[i];
      paths.forEach(({ cost }, c) => {
        const trial = cost + skipped - through;
        if (trial < best) {
          best = trial;
          end = i;
          choice = c;
        }
      });
    }
    for (const { offset } of track) frames[offset] = 0;
    while (end >= 0) {
      const { offset, candidates, paths, confidence, mismatch } = track[end];
      frames[offset] = mismatch ? 0.76 * confidence : confidence;
      frames.set(candidates[choice].points, offset + 1);
      const path = paths[choice];
      end = path.index;
      choice = path.choice;
    }
    track.length = 0;
    skipped = 0;
  };
  for (let frame = 0; frame < count; frame++) {
    const offset = frame * handFrameSize + side * handObservationSize;
    if (!frames[offset]) continue;
    if (track.length && frame - track.at(-1).frame > maxGap) write();
    const candidates = depthCandidates(frames.slice(offset + 1, offset + handObservationSize), side);
    const native = nativeDepth[frame * 2 + side];
    if (native) {
      const direct = {
        points: native.points,
        axes: native.axes,
        cost: 2.5 * native.residual ** 2 + 0.85 * extensionCost(native.points, native.axes, side),
      };
      candidates.push(direct);
      for (const candidate of candidates.slice(0, -1)) {
        candidate.cost += 0.15 * clamp(1 - native.residual / 0.4, 0, 1);
      }
    }
    const confidence = frames[offset],
      mismatch = opposite[frame * 2 + side];
    const paths = candidates.map((candidate) => {
      let best = !track.length || frame - track[0].frame <= maxBridge ? skipped : Infinity;
      let index = -1,
        choice = 0;
      for (let i = track.length - 1; i >= 0; i--) {
        const prior = track[i],
          gap = frame - prior.frame;
        if (gap > maxBridge) break;
        prior.candidates.forEach((other, c) => {
          const cost = prior.paths[c].cost + skipped - prior.through + transition(other, candidate, gap);
          if (cost < best) {
            best = cost;
            index = i;
            choice = c;
          }
        });
      }
      return { cost: best + (candidate.cost + 0.65 * mismatch) * confidence, index, choice };
    });
    skipped += 0.42 + 0.5 * confidence;
    track.push({ frame, offset, candidates, paths, confidence, mismatch, through: skipped });
  }
  write();
}
