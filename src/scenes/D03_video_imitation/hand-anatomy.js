import { fingerChains } from '../../gesture/landmarks.js';
import { clamp, cross, difference, dot, unit } from './direction-fit.js';
import { handAxes } from './hand-depth.js';
import { handFrameSize, handObservationSize } from './hand-skeleton.js';

const radians = (degrees) => (degrees * Math.PI) / 180;
const perpendicular = (vector, axis) => unit(vector.map((value, i) => value - dot(vector, axis) * axis[i]));
export const fingerFlexion = [
  [-5, 95],
  [0, 110],
  [0, 80],
].map((range) => range.map(radians));
export const thumbFlexion = [
  [-60, 80],
  [-5, 65],
  [0, 85],
].map((range) => range.map(radians));
export const fingerSpread = [24, 17, 17, 24].map(radians);
export const distalCoupling = 0.85;
export const distalAllowance = radians(15);
export const spreadCoupling = [0.12, 0.04];
export const commonSpread = radians(9);
export const adjacentSpread = radians(29);

export function estimateFingerLengths(frames, side) {
  const offset = side * handObservationSize;
  const lengths = fingerChains.map(() => [[], [], []]);
  for (let i = offset; i < frames.length; i += handFrameSize) {
    if (!frames[i]) continue;
    const points = frames.subarray(i + 1, i + handObservationSize);
    const axes = handAxes(points);
    if (!axes) continue;
    for (const [finger, chain] of fingerChains.entries())
      for (let j = 1; j < chain.length; j++) {
        const length = Math.hypot(...difference(points, 3 * chain[j], 3 * chain[j - 1]));
        if (length >= 0.05 && length <= 0.8) lengths[finger][j - 1].push(length);
      }
  }
  return lengths.map((finger) =>
    finger.map((samples) =>
      samples.length ? samples.sort((a, b) => a - b)[Math.floor(samples.length / 2)] : 0,
    ),
  );
}

function angles(measured, forward, bend) {
  const side = cross(forward, bend);
  return [
    Math.atan2(dot(measured, bend), dot(measured, forward)),
    Math.asin(clamp(dot(measured, side), -1, 1)),
  ];
}

function direction(forward, bend, angle, spread) {
  const side = cross(forward, bend);
  return forward.map(
    (value, i) =>
      Math.cos(spread) * (Math.cos(angle) * value + Math.sin(angle) * bend[i]) + Math.sin(spread) * side[i],
  );
}

function fitFinger(points, chain, along, flexion, lengths, depthWeight, limits, spreadLimit, coupled) {
  const joints = chain.map((i) => points.slice(3 * i, 3 * (i + 1)));
  const segments = chain.slice(1).map((joint, i) => difference(points, joint * 3, chain[i] * 3));
  if (segments.some((segment) => Math.hypot(...segment) < 0.025)) return;
  const bounds = limits.flatMap((range, i) => [range, i ? [0, 0] : [-spreadLimit, spreadLimit]]);
  const nominal = segments.map((segment, i) => {
    const measured = Math.hypot(...segment),
      imageLength = Math.hypot(segment[1], segment[2]);
    return Math.max(imageLength * 0.97, lengths?.[i] ? 0.45 * measured + 0.55 * lengths[i] : measured);
  });
  const initialHinge = unit(cross(along, flexion));
  if (Math.hypot(...initialHinge) < 0.5) return;
  let forward = along,
    hinge = initialHinge;
  const parameters = segments.flatMap((segment, i) => {
    const bend = unit(cross(hinge, forward));
    const values = angles(unit(segment), forward, bend).map((value, axis) =>
      clamp(value, ...bounds[2 * i + axis]),
    );
    forward = direction(forward, bend, ...values);
    if (!i) hinge = coupled ? perpendicular(hinge, forward) : unit(cross(forward, flexion));
    return values;
  });
  const initial = parameters.slice();
  const envelopeFor = (mcp, pip) =>
    Math.max(0, spreadLimit - spreadCoupling[0] * mcp - spreadCoupling[1] * pip);
  const enforceCoupling = (values) => {
    if (!coupled) return values;
    const [mcp, spread, pip, , dip] = values;
    const envelope = envelopeFor(mcp, pip);
    const corrected = values.slice();
    corrected[1] = clamp(spread, -envelope, envelope);
    corrected[4] = Math.min(dip, distalCoupling * pip + distalAllowance);
    return corrected;
  };
  const evaluate = (values) => {
    let forward = along,
      hinge = initialHinge,
      current = joints[0];
    const positions = [];
    let cost = 0;
    for (let i = 0; i < 3; i++) {
      const bend = unit(cross(hinge, forward));
      forward = direction(forward, bend, values[2 * i], values[2 * i + 1]);
      if (!i) hinge = coupled ? perpendicular(hinge, forward) : unit(cross(forward, flexion));
      current = forward.map((value, axis) => current[axis] + nominal[i] * value);
      positions.push(current);
      cost += current.reduce(
        (sum, value, axis) => sum + (axis ? 1 : depthWeight) * (value - joints[i + 1][axis]) ** 2,
        0,
      );
    }
    cost += values.reduce((sum, value, i) => sum + (i % 2 ? 0.012 : 0.003) * (value - initial[i]) ** 2, 0);
    if (coupled) cost += 0.012 * (values[4] - 0.65 * Math.max(0, values[2])) ** 2;
    return { cost, positions };
  };
  let best = evaluate(enforceCoupling(parameters));
  const degrees = [0, 1, 2, 4];
  for (const step of [0.34, 0.2, 0.11, 0.055, 0.025])
    for (const i of degrees) {
      const original = parameters[i],
        range = bounds[i];
      let selected = original;
      for (const sign of [-1, 1]) {
        parameters[i] = clamp(original + sign * step, ...range);
        const candidate = evaluate(enforceCoupling(parameters));
        if (candidate.cost < best.cost) {
          best = candidate;
          selected = parameters[i];
        }
      }
      parameters[i] = selected;
    }
  const fitted = enforceCoupling(parameters);
  const write = (spread = fitted[1]) => {
    fitted[1] = spread;
    const { positions } = evaluate(fitted);
    for (const [i, position] of positions.entries()) points.set(position, 3 * chain[i + 1]);
  };
  if (!coupled) {
    write();
    return;
  }
  return { spread: fitted[1], limit: Math.min(spreadLimit, envelopeFor(fitted[0], fitted[2])), write };
}

export function constrainHand(points, side, nominalLengths) {
  const axes = handAxes(points, 0.04);
  if (!axes) return;
  const along = axes[2].map((value) => -value);
  const palmNormal = axes[1].map((value) => (side ? value : -value));
  const thumbBend = unit(palmNormal.map((value, i) => value - axes[0][i]));
  const depthWeight = 0.18 + 0.3 * Math.abs(palmNormal[0]);
  const digits = [];
  for (const [finger, chain] of fingerChains.entries()) {
    const forward = finger ? along : unit(difference(points, 3, 0));
    const fit = fitFinger(
      points,
      chain,
      forward,
      finger ? palmNormal : thumbBend,
      nominalLengths?.[finger],
      depthWeight,
      finger ? fingerFlexion : thumbFlexion,
      finger ? fingerSpread[finger - 1] : radians(50),
      !!finger,
    );
    if (finger) digits.push(fit ?? { spread: 0, limit: 0 });
  }
  const spreads = digits.map(({ spread, limit }) => clamp(spread, -limit, limit));
  const mean = Math.abs(spreads.reduce((sum, value) => sum + value, 0) / spreads.length);
  const largestGap = Math.max(...spreads.slice(1).map((spread, i) => Math.abs(spread - spreads[i])));
  const scale = Math.min(1, commonSpread / Math.max(mean, 1e-6), adjacentSpread / Math.max(largestGap, 1e-6));
  digits.forEach(({ write }, i) => write?.(spreads[i] * scale));
}
