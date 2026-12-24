import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { Matrix, SingularValueDecomposition } from 'ml-matrix';
import { referenceFocalLength } from './camera-geometry.js';
import { fingerChains } from './landmarks.js';

const palmJoints = [0, 5, 9, 13, 17];
const cropJoints = [0, 1, 2, 3, 5, 6, 9, 10, 13, 14, 17, 18];
const boneLengths = [
  [0.38, 0.3, 0.27],
  [0.48, 0.29, 0.22],
  [0.55, 0.34, 0.24],
  [0.51, 0.32, 0.23],
  [0.39, 0.24, 0.22],
];
const palmShape = [
  [0.02, -0.58],
  [-0.5, 0.42],
  [-0.16, 0.48],
  [0.17, 0.44],
  [0.5, 0.32],
].map(([x, y]) => new Vector3(x, y, 0));
const palmCenter = palmShape
  .reduce((center, point) => center.add(point), new Vector3())
  .divideScalar(palmShape.length);
for (const point of palmShape) point.sub(palmCenter);
const nominalPalmWidth = 0.075;
const minPoseQuality = 0.31;
export const gripThresholds = { engage: 0.64, release: 0.41 };

const ramp = (value, from, to) => MathUtils.smoothstep(value, from, to);
const pointOK = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
const borderWeight = ({ x, y }) => ramp(Math.min(x, 1 - x, y, 1 - y), -0.03, 0.045);
const weightedCenter = (points, weights, total) =>
  points.reduce((center, point, i) => center.addScaledVector(point, weights[i] / total), new Vector3());

function palmDimensions(points) {
  const knuckles = points[5].clone().add(points[9]).add(points[13]).add(points[17]).multiplyScalar(0.25);
  const across = points[17].clone().sub(points[5]);
  const along = knuckles.clone().sub(points[0]);
  return { across, along };
}

function palmDepthGain({ across, along }) {
  const acrossImage = across.x ** 2 + across.y ** 2;
  const alongImage = along.x ** 2 + along.y ** 2;
  const imageSpan = Math.sqrt(Math.max(acrossImage, alongImage));
  const depthDifference = along.z ** 2 - across.z ** 2;
  const requiredGainSquared = (acrossImage - alongImage) / depthDifference;
  if (!Number.isFinite(requiredGainSquared) || requiredGainSquared <= 1 || imageSpan < 0.025) return 1;
  const foreshortening =
    1 - Math.min(across.length(), along.length()) / Math.max(across.length(), along.length());
  const depthEvidence = Math.sqrt(Math.abs(depthDifference)) / imageSpan;
  const strength = ramp(foreshortening, 0.23, 0.49) * ramp(depthEvidence, 0.1, 0.21);
  return MathUtils.lerp(1, Math.min(4, Math.sqrt(requiredGainSquared)), strength);
}

function cropWidth(landmarks, aspect) {
  const wrist = landmarks[0];
  const middle = landmarks[9];
  const knuckleX = (landmarks[5].x + landmarks[13].x + 2 * middle.x) / 4;
  const knuckleY = (landmarks[5].y + landmarks[13].y + 2 * middle.y) / 4;
  const angle = Math.PI / 2 - Math.atan2((wrist.y - knuckleY) * aspect, knuckleX - wrist.x);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const x = [],
    y = [];
  for (const i of cropJoints) {
    const point = landmarks[i];
    x.push(cos * point.x + sin * point.y * aspect);
    y.push(-sin * point.x + cos * point.y * aspect);
  }
  return 2 * Math.max(Math.max(...x) - Math.min(...x), Math.max(...y) - Math.min(...y));
}

function fitSimilarity(target, weights) {
  const sourceCenter = new Vector3();
  const targetCenter = new Vector3();
  const weightTotal = weights.reduce((sum, weight) => sum + weight, 0);
  if (weightTotal < 2.2) return null;
  weights.forEach((weight, i) => {
    sourceCenter.addScaledVector(palmShape[i], weight / weightTotal);
    targetCenter.addScaledVector(target[i], weight / weightTotal);
  });
  const source = palmShape.map((point) => point.clone().sub(sourceCenter));
  const centered = target.map((point) => point.clone().sub(targetCenter));
  const cov = new Matrix(
    ['x', 'y', 'z'].map((a) =>
      ['x', 'y', 'z'].map((b) =>
        weights.reduce((sum, weight, i) => sum + weight * source[i][a] * centered[i][b], 0),
      ),
    ),
  );
  const { leftSingularVectors: u, rightSingularVectors: v, diagonal } = new SingularValueDecomposition(cov);
  if (diagonal[1] < 0.12 * diagonal[0] || diagonal[1] < 1e-5) return null;
  const rotation = v.mmul(u.transpose());
  const axisX = new Vector3(...rotation.getColumn(0));
  const axisY = new Vector3(...rotation.getColumn(1));
  const axisZ = new Vector3().crossVectors(axisX, axisY);
  const quaternion = new Quaternion()
    .setFromRotationMatrix(new Matrix4().makeBasis(axisX, axisY, axisZ))
    .normalize();
  const rotated = source.map((point) => point.applyQuaternion(quaternion));
  const { dot, energy } = weights.reduce(
    (sum, weight, i) => ({
      dot: sum.dot + weight * rotated[i].dot(centered[i]),
      energy: sum.energy + weight * rotated[i].lengthSq(),
    }),
    { dot: 0, energy: 0 },
  );
  const scale = dot / energy;
  if (scale < 0.025 || scale > 0.55) return null;
  const center = targetCenter.sub(sourceCenter.applyQuaternion(quaternion).multiplyScalar(scale));
  const errors = palmShape.map(
    (point, i) =>
      point.clone().applyQuaternion(quaternion).multiplyScalar(scale).add(center).distanceTo(target[i]) /
      scale,
  );
  return { quaternion, scale, errors };
}

function fitPalmDepth(target, weights, score, span) {
  const initial = fitSimilarity(target, weights);
  if (!initial) return null;
  const robust = weights.map((weight, i) => weight / (1 + (initial.errors[i] / 0.19) ** 2));
  const fit = fitSimilarity(target, robust);
  if (!fit) return null;
  const residual =
    fit.errors.reduce((sum, error, i) => sum + weights[i] * Math.min(error, 0.45), 0) /
    weights.reduce((sum, weight) => sum + weight, 0);
  const quality = score * (1 - ramp(residual, 0.075, 0.26)) * span;
  return { ...fit, quality };
}

function projectPalm(target, weights, maxScale = 0.55) {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (total < 2.2) return null;
  const sourceCenter = weightedCenter(palmShape, weights, total);
  const center = weightedCenter(target, weights, total);
  let xx = 0,
    xy = 0,
    yy = 0;
  const crossX = new Vector3(),
    crossY = new Vector3();
  for (let i = 0; i < target.length; i++) {
    const weight = weights[i];
    const { x, y } = palmShape[i].clone().sub(sourceCenter);
    const offset = target[i].clone().sub(center);
    xx += weight * x * x;
    xy += weight * x * y;
    yy += weight * y * y;
    crossX.addScaledVector(offset, weight * x);
    crossY.addScaledVector(offset, weight * y);
  }
  const determinant = xx * yy - xy * xy;
  if (determinant < 1e-4) return null;
  const axisX = crossX.clone().multiplyScalar(yy).addScaledVector(crossY, -xy).divideScalar(determinant);
  const axisY = crossY.multiplyScalar(xx).addScaledVector(crossX, -xy).divideScalar(determinant);
  const {
    rightSingularVectors: axes,
    diagonal: [scale],
  } = new SingularValueDecomposition(
    new Matrix([
      [axisX.x, axisY.x],
      [axisX.y, axisY.y],
    ]),
  );
  if (scale < 0.025 || scale > maxScale) return null;
  const [x, y] = axes.getColumn(0);
  const strong = axisX.clone().multiplyScalar(x).addScaledVector(axisY, y).divideScalar(scale);
  const weak = axisY.clone().multiplyScalar(x).addScaledVector(axisX, -y).divideScalar(scale);
  const depth = weak.z;
  strong.z = 0;
  const signedRatio = MathUtils.clamp(strong.x * weak.y - strong.y * weak.x, -1, 1);
  const residual =
    target.reduce((sum, point, i) => {
      const projected = center
        .clone()
        .addScaledVector(axisX, palmShape[i].x - sourceCenter.x)
        .addScaledVector(axisY, palmShape[i].y - sourceCenter.y);
      return sum + weights[i] * Math.hypot(point.x - projected.x, point.y - projected.y);
    }, 0) /
    (scale * total);
  return { strong, x, y, signedRatio, depth, residual, scale };
}

function palmRotation(projection, fit, score, span) {
  if (!projection) return null;
  const { strong, x, y, signedRatio, depth, residual } = projection;
  const quality = score * span * (1 - ramp(residual, 0.045, 0.2));
  const blend = fit ? (1 - ramp(Math.abs(signedRatio), 0.22, 0.62)) * (1 - 0.2 * fit.quality) : 1;
  const sign = Math.sign(depth) || 1;
  const fitDepth = fit && new Vector3(-y, x, 0).applyQuaternion(fit.quaternion).z;
  const build = (direction) => {
    const weak = new Vector3(
      -strong.y * signedRatio,
      strong.x * signedRatio,
      direction * Math.sqrt(1 - signedRatio ** 2),
    );
    const axisX = strong.clone().multiplyScalar(x).addScaledVector(weak, -y);
    const axisY = strong.clone().multiplyScalar(y).addScaledVector(weak, x);
    const rotation = new Quaternion()
      .setFromRotationMatrix(new Matrix4().makeBasis(axisX, axisY, new Vector3().crossVectors(axisX, axisY)))
      .normalize();
    if (!fit || blend === 1) return rotation;
    const base = fit.quaternion.clone();
    if (direction * fitDepth < 0) {
      const reflected = new Quaternion(-base.x, -base.y, base.z, base.w);
      base.slerp(reflected, ramp(blend, 0.15, 0.6));
    }
    return base.slerp(rotation, blend);
  };
  const quaternion = build(sign);
  const alternate = blend > 0.05 ? build(-sign) : null;
  const depthPenalty = MathUtils.lerp(0.14, 1.45, ramp(Math.abs(depth), 0.025, 0.24));
  return { quaternion, alternate, depthPenalty, rotationQuality: quality };
}

export function liftPalmDepths(points) {
  const landmarks = palmJoints.map((i) => new Vector3(-points[i * 3 + 1], points[i * 3 + 2], points[i * 3]));
  const projection = projectPalm(landmarks, [1.25, 1, 1, 1, 1], Infinity);
  if (!projection) return null;
  const { x, y, signedRatio, residual, scale, depth } = projection;
  const strength = (1 - ramp(Math.abs(signedRatio), 0.14, 0.68)) * (1 - ramp(residual, 0.05, 0.2));
  if (strength < 0.02) return null;
  const depths = palmShape.map((point) => {
    const offset = point.clone().sub(palmShape[0]);
    return (-y * offset.x + x * offset.y) * Math.sqrt(1 - signedRatio ** 2) * scale;
  });
  return { depths, strength, preference: depth / scale };
}

function perspectivePosition(target, weights, quaternion, scale) {
  const focalLength = referenceFocalLength;
  const rotated = palmShape.map((point) => point.clone().applyQuaternion(quaternion));
  const intercepts = rotated.map(
    ({ x, y, z }, i) =>
      new Vector3(-x - (target[i].x * z) / focalLength, -y - (target[i].y * z) / focalLength, 0),
  );

  const weightTotal = weights.reduce((sum, weight) => sum + weight, 0);
  const frontDepth = Math.max(...rotated.map((point) => point.z));
  let robust = weights;
  let position, residual;
  for (let pass = 0; pass < 2; pass++) {
    const total = robust.reduce((sum, weight) => sum + weight, 0);
    const center = weightedCenter(target, robust, total);
    const mean = weightedCenter(intercepts, robust, total);
    let covariance = 0,
      variance = 0;
    for (let i = 0; i < target.length; i++) {
      const x = target[i].x - center.x;
      const y = target[i].y - center.y;
      covariance += robust[i] * (x * (intercepts[i].x - mean.x) + y * (intercepts[i].y - mean.y));
      variance += robust[i] * (x * x + y * y);
    }
    if (variance < 1e-6) return null;
    const depth = (-focalLength * covariance) / variance;
    if (!Number.isFinite(depth) || depth <= frontDepth) return null;
    position = new Vector3(
      mean.x + (center.x * depth) / focalLength,
      mean.y + (center.y * depth) / focalLength,
      -depth,
    );
    const errors = rotated.map((point, i) => {
      const translated = point.clone().add(position);
      const ratio = -focalLength / translated.z;
      return Math.hypot(translated.x * ratio - target[i].x, translated.y * ratio - target[i].y) / scale;
    });
    residual = errors.reduce((sum, error, i) => sum + weights[i] * Math.min(error, 0.45), 0) / weightTotal;
    robust = weights.map((weight, i) => weight / (1 + (errors[i] / 0.15) ** 2));
  }
  return { position: position.multiplyScalar(nominalPalmWidth), residual };
}

function palmPose(points, landmarks, score, depthGain) {
  const focalLength = referenceFocalLength;
  const weights = palmJoints.map((i) => borderWeight(landmarks[i]) * (i === 0 ? 1.25 : 1));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (total < 2.2) return null;
  const image = palmJoints.map((i) => points[i]);
  const ray = weightedCenter(image, weights, total);
  ray.z = -focalLength;
  const fromPalmView = new Quaternion().setFromUnitVectors(new Vector3(0, 0, -1), ray.normalize());
  const toPalmView = fromPalmView.clone().invert();
  const target = image.map(({ x, y, z }) => {
    const local = new Vector3(x, y, -focalLength).applyQuaternion(toPalmView);
    return new Vector3((-local.x * focalLength) / local.z, (-local.y * focalLength) / local.z, z);
  });
  const imageSpan = Math.hypot(
    Math.max(...target.map((p) => p.x)) - Math.min(...target.map((p) => p.x)),
    Math.max(...target.map((p) => p.y)) - Math.min(...target.map((p) => p.y)),
  );
  const span = ramp(imageSpan, 0.035, 0.085);
  const fit = fitPalmDepth(
    target.map(({ x, y, z }) => new Vector3(x, y, z * depthGain)),
    weights,
    score,
    span,
  );
  const projection = projectPalm(target, weights);
  const orientation =
    palmRotation(projection, fit, score, span) ??
    (fit && { quaternion: fit.quaternion, rotationQuality: fit.quality });
  if (!orientation) return null;

  const scale = projection?.scale ?? fit.scale;
  const estimate = (quaternion) => {
    const positionFit = perspectivePosition(target, weights, quaternion, scale);
    return (
      positionFit && {
        position: positionFit.position.applyQuaternion(fromPalmView),
        quality: score * span * (1 - ramp(positionFit.residual, 0.06, 0.24)),
      }
    );
  };
  const primary = estimate(orientation.quaternion);
  const alternate = orientation.alternate && estimate(orientation.alternate);
  return {
    ...fit,
    ...orientation,
    scale,
    quality: 0,
    ...primary,
    quaternion: orientation.quaternion.premultiply(fromPalmView),
    alternate: orientation.alternate?.premultiply(fromPalmView),
    alternatePosition: alternate?.position,
    alternateQuality: alternate?.quality,
  };
}

function fingertipApex(tips, weights) {
  const costs = tips.map((tip) =>
    tips.reduce((sum, other, i) => sum + weights[i] * Math.min(tip.distanceToSquared(other), 0.72 ** 2), 0),
  );
  const seed = tips[costs.indexOf(Math.min(...costs))];
  const clusterWeights = weights.map(
    (weight, i) => weight * (1 - ramp(tips[i].distanceTo(seed), 0.55, 0.85)),
  );
  const total = clusterWeights.reduce((sum, weight) => sum + weight, 0);
  return weightedCenter(tips, clusterWeights, total);
}

function radialDistance(point, apex, axis) {
  const offset = point.clone().sub(apex);
  return Math.sqrt(Math.max(0, offset.lengthSq() - offset.dot(axis) ** 2));
}

function convergenceScore(pairContraction, radialContraction) {
  const logit =
    -1.5 +
    8.3 * MathUtils.clamp(pairContraction, -0.25, 0.35) +
    8.8 * MathUtils.clamp(radialContraction, -0.2, 0.4);
  return 1 / (1 + Math.exp(-logit));
}

function fingerEvidence(points, landmarks, palm, handScore) {
  const { along, across } = palm;
  const scale = Math.max(along.length(), across.length());
  if (scale < 0.022) return { votes: [], closure: null };
  const fingers = fingerChains.map((chain, i) => {
    const joints = chain.map((j) => points[j].clone().sub(points[0]).divideScalar(scale));
    const consistency = joints.slice(1).map((joint, k) => {
      const ratio = joint.distanceTo(joints[k]) / boneLengths[i][k];
      return ramp(ratio, 0.25, 0.57) * (1 - ramp(ratio, 1.65, 2.6));
    });
    const inFrame = Math.min(...chain.map((j) => borderWeight(landmarks[j])));
    const reliability = handScore * inFrame * (0.3 + 0.7 * Math.min(...consistency));
    const [base, middle, , tip] = joints;
    return { base, middle, tip, reliability, pairContraction: 0, pairWeight: 0 };
  });
  const reliabilityWeights = fingers.map(({ reliability }) => (reliability >= 0.3 ? reliability ** 2 : 0));
  const total = reliabilityWeights.reduce((sum, weight) => sum + weight, 0);
  if (fingers.filter(({ reliability }) => reliability >= 0.3).length < 3 || total < 0.56) {
    const votes = fingers.map(({ reliability }) => ({ reliability, closure: 0 }));
    return { votes, closure: null };
  }

  const apex = fingertipApex(
    fingers.map(({ tip }) => tip),
    reliabilityWeights,
  );
  const axis = apex.clone().normalize();
  let pairContraction = 0;
  let pairWeight = 0;
  for (let i = 0; i < fingers.length; i++) {
    const a = fingers[i];
    for (let j = i + 1; j < fingers.length; j++) {
      const b = fingers[j];
      const weight = reliabilityWeights[i] * reliabilityWeights[j];
      const contraction = weight * (a.base.distanceTo(b.base) - a.tip.distanceTo(b.tip));
      a.pairContraction += contraction;
      b.pairContraction += contraction;
      a.pairWeight += weight;
      b.pairWeight += weight;
      pairContraction += contraction;
      pairWeight += weight;
    }
  }

  const meanPairContraction = pairContraction / pairWeight;
  let radialContraction = 0;
  let straightness = 0;
  let axialAdvance = 0;
  let separatedTip = 0;
  const votes = fingers.map(({ base, middle, tip, reliability, pairContraction, pairWeight }, i) => {
    const radius = tip.distanceTo(apex);
    const contraction = radialDistance(middle, apex, axis) - radialDistance(tip, apex, axis);
    const weight = reliabilityWeights[i] / total;
    const distalDirection = tip.clone().sub(middle);
    radialContraction += weight * contraction;
    axialAdvance += weight * distalDirection.dot(axis);
    straightness += weight * distalDirection.normalize().dot(middle.clone().sub(base).normalize());
    separatedTip = Math.max(separatedTip, radius * MathUtils.clamp((reliability - 0.36) / 0.37, 0, 1));
    const closure = pairWeight
      ? Math.min(convergenceScore(pairContraction / pairWeight, contraction), 1 - ramp(radius, 0.26, 0.74))
      : 0;
    return { reliability, closure };
  });

  const palmLength = along.clone().divideScalar(scale);
  const palmProjection = MathUtils.clamp(apex.dot(palmLength) / Math.max(0.001, palmLength.lengthSq()), 0, 1);
  const clearance = apex.distanceTo(palmLength.multiplyScalar(palmProjection));
  const extension = Math.max(ramp(clearance, 0.13, 0.42), ramp(apex.length(), 0.72, 1.15));
  const forwardEvidence = Math.max(ramp(axialAdvance, -0.17, 0.08), ramp(meanPairContraction, 0.1, 0.24));
  const fistGuard = MathUtils.lerp(extension, 1, ramp(straightness, -0.46, 0.02)) * forwardEvidence;
  const closure = Math.min(
    convergenceScore(meanPairContraction, radialContraction) * fistGuard,
    1 - ramp(separatedTip, 0.9, 1.3),
  );
  return { votes, closure };
}

export function handLandmarkGeometry(hand, width, height, previous, focalLength = referenceFocalLength) {
  if (
    !hand ||
    !Number.isFinite(hand.score) ||
    hand.landmarks.length !== 21 ||
    !hand.landmarks.every(pointOK) ||
    !width ||
    !height
  )
    return null;
  const aspect = height / width;
  const { landmarks, score } = hand;
  const matchingFrame = previous?.width === width && previous?.height === height;
  const referenceScale = referenceFocalLength / focalLength;
  const depthScale =
    (hand.imageDepthScale ?? cropWidth(matchingFrame ? previous.landmarks : landmarks, aspect)) *
    referenceScale;
  const wristZ = landmarks[0].z;
  const points = landmarks.map(
    ({ x, y, z }) =>
      new Vector3((0.5 - x) * referenceScale, (0.5 - y) * aspect * referenceScale, (wristZ - z) * depthScale),
  );
  const palm = palmDimensions(points);
  const depthGain = palmDepthGain(palm);
  return { points, palm, depthScale, depthGain };
}

export function measureHand(hand, width, height, previous, focalLength = referenceFocalLength) {
  const geometry = handLandmarkGeometry(hand, width, height, previous, focalLength);
  if (!geometry) return null;
  const { points, palm, depthScale, depthGain } = geometry;
  const { landmarks, score } = hand;
  const pose = palmPose(points, landmarks, score, depthGain);
  return { quality: 0, depthScale, depthGain, ...pose, ...fingerEvidence(points, landmarks, palm, score) };
}

const smoothing = (frequency, seconds) => 1 - Math.exp(-2 * Math.PI * frequency * seconds);

const positionFilter = [
  { minFrequency: 2.7, speedGain: 15, maxSpeed: 2.4 },
  { minFrequency: 2.7, speedGain: 15, maxSpeed: 2.4 },
  { minFrequency: 1.55, speedGain: 14, maxSpeed: 1.6 },
];
const rotationFilter = [
  { minFrequency: 2.5, speedGain: 1.35, maxSpeed: 8 },
  { minFrequency: 2.5, speedGain: 1.35, maxSpeed: 8 },
  { minFrequency: 3.0, speedGain: 1.35, maxSpeed: 10 },
];

function rotationVector({ x, y, z, w }) {
  const delta = new Vector3(x, y, z);
  const length = delta.length();
  if (length < 1e-8) return delta.multiplyScalar(w < 0 ? -2 : 2);
  return delta.multiplyScalar((2 * Math.atan2(length, Math.abs(w)) * (w < 0 ? -1 : 1)) / length);
}

function rotationStep(delta) {
  const angle = delta.length();
  return angle ? new Quaternion().setFromAxisAngle(delta.divideScalar(angle), angle) : new Quaternion();
}

function filterInterval(elapsed, interval) {
  return Math.min(elapsed, MathUtils.clamp(1.25 * interval, 0.035, 0.075));
}

function spikeWeight(step, velocity, maxSpeed, dt) {
  return ramp(Math.abs(step - velocity * dt) / maxSpeed, 0.025 + 0.75 * dt, 0.045 + 1.5 * dt);
}

function trimRotationSpike(error, observationDelta, velocity, dt) {
  const correction = rotationVector(error);
  const magnitude = correction.length();
  if (!magnitude) return error;
  const quaternionAxes = [error.x, error.y, error.z];
  for (let i = 0; i < 3; i++) {
    const change = observationDelta.getComponent(i);
    const component = correction.getComponent(i);
    const dominance = ramp(Math.abs(component) / magnitude, 0.85, 0.98);
    if (!dominance || change * component <= 0) continue;

    const { maxSpeed } = rotationFilter[i];
    const rate = velocity.getComponent(i);
    const weight = Math.min(
      spikeWeight(change, rate, maxSpeed, dt),
      spikeWeight(component, rate, maxSpeed, dt),
    );
    if (weight) {
      const twist = 2 * Math.atan2((error.w < 0 ? -1 : 1) * quaternionAxes[i], Math.abs(error.w));
      const axis = new Vector3().setComponent(i, 1);
      error.premultiply(new Quaternion().setFromAxisAngle(axis, -twist * weight * dominance));
    }
    break;
  }
  return error;
}

function filterStep(correction, observationDelta, velocity, quality, elapsed, dt, axes) {
  for (let i = 0; i < 3; i++) {
    const { minFrequency, speedGain, maxSpeed } = axes[i];
    const observedStep = observationDelta.getComponent(i);
    const observedRate = observedStep / elapsed;
    const speed = Math.abs(observedRate);
    const boundedRate =
      MathUtils.clamp(observedRate, -maxSpeed, maxSpeed) * (1 - ramp(speed, maxSpeed, 2 * maxSpeed));
    const previousRate = velocity.getComponent(i);
    const rate = MathUtils.lerp(previousRate, boundedRate, smoothing(3, dt));
    velocity.setComponent(i, rate);
    const cutoff = (0.55 + 0.45 * quality) * (minFrequency + Math.min(9, speedGain * Math.abs(rate)));
    const outlier = spikeWeight(observedStep, previousRate, maxSpeed, dt);
    const limit = maxSpeed * MathUtils.lerp(dt + 0.018, 0.009, outlier);
    const remaining = MathUtils.clamp(correction.getComponent(i), -limit, limit);
    const step = remaining * smoothing(cutoff, dt);
    const stepLimit = dt * Math.min(maxSpeed, 0.3 * maxSpeed + 1.2 * Math.abs(rate));
    correction.setComponent(i, MathUtils.clamp(step, -stepLimit, stepLimit));
  }
  return correction;
}

function choosePalm(sample, previous) {
  if (
    !sample?.quaternion ||
    !previous ||
    !sample.alternate ||
    previous.angleTo(sample.alternate) + sample.depthPenalty >= previous.angleTo(sample.quaternion)
  )
    return sample;
  return {
    ...sample,
    quaternion: sample.alternate,
    position: sample.alternatePosition,
    quality: sample.alternateQuality ?? 0,
  };
}

export class RelativeHandControl {
  state = 'waiting';
  pose = null;
  anchor = null;
  pinched = false;
  lastPose = -Infinity;
  lastPosition = -Infinity;
  lastFrame = -Infinity;
  frameInterval = 0;
  linearVelocity = new Vector3();
  angularVelocity = new Vector3();

  resetTracking(state = 'waiting') {
    this.pinched = false;
    this.resetPose(state);
  }

  resetPose(state = 'searching') {
    this.state = state;
    this.anchor = this.pose = null;
    this.lastPose = this.lastPosition = this.lastFrame = -Infinity;
    this.frameInterval = 0;
    this.linearVelocity.set(0, 0, 0);
    this.angularVelocity.set(0, 0, 0);
  }

  tick(now) {
    if (
      this.pose &&
      now - Math.max(this.lastPose, this.lastPosition) > Math.max(650, 4 * this.frameInterval)
    ) {
      this.anchor = this.pose = null;
      this.state = 'lost';
    }
    return this.state;
  }

  updatePosition(sample, now) {
    if (!(sample?.quality >= minPoseQuality) || !sample.position || now <= this.lastPosition) return;
    const { position, quality } = sample;
    const elapsed = (now - this.lastPosition) / 1000;
    const dt = filterInterval(elapsed, this.frameInterval / 1000);
    const step = filterStep(
      position.clone().sub(this.pose.position),
      position.clone().sub(this.pose.rawPosition),
      this.linearVelocity,
      quality,
      elapsed,
      dt,
      positionFilter,
    );
    this.pose.position.add(step);
    this.pose.rawPosition.copy(position);
    this.lastPosition = now;
  }

  updateRotation(sample, now) {
    if (!(sample?.rotationQuality >= minPoseQuality) || !sample.quaternion || now <= this.lastPose) return;
    const { quaternion, rotationQuality } = sample;
    const elapsed = (now - this.lastPose) / 1000;
    const dt = filterInterval(elapsed, this.frameInterval / 1000);
    const filteredInverse = this.pose.quaternion.clone().invert();
    const rawInverse = this.pose.rawRotation.clone().invert();
    const error = quaternion.clone().multiply(filteredInverse);
    const observedDelta = rotationVector(quaternion.clone().multiply(rawInverse));
    const correction = rotationVector(trimRotationSpike(error, observedDelta, this.angularVelocity, dt));
    const step = filterStep(
      correction,
      observedDelta,
      this.angularVelocity,
      rotationQuality,
      elapsed,
      dt,
      rotationFilter,
    );
    this.pose.quaternion.premultiply(rotationStep(step)).normalize();
    this.pose.rawRotation.copy(quaternion);
    this.lastPose = now;
  }

  update(sample, now) {
    this.tick(now);
    const interval = now - this.lastFrame;
    if (interval > 0 && interval <= 650) {
      this.frameInterval = this.frameInterval ? MathUtils.lerp(this.frameInterval, interval, 0.16) : interval;
    }
    this.lastFrame = now;

    const closure = sample?.closure;
    if (
      closure != null &&
      (this.pinched ? closure <= gripThresholds.release : closure >= gripThresholds.engage)
    ) {
      this.pinched = !this.pinched;
      this.anchor = null;
    }
    const observation = choosePalm(sample, this.pose?.quaternion);
    if (!this.pose) {
      if (
        !observation?.position ||
        !observation.quaternion ||
        !(observation.quality >= minPoseQuality && observation.rotationQuality >= minPoseQuality)
      )
        return;
      const { position, quaternion } = observation;
      this.pose = {
        position: position.clone(),
        quaternion: quaternion.clone(),
        rawPosition: position.clone(),
        rawRotation: quaternion.clone(),
      };
      this.lastPosition = this.lastPose = now;
      this.linearVelocity.set(0, 0, 0);
      this.angularVelocity.set(0, 0, 0);
    } else {
      this.updatePosition(observation, now);
      this.updateRotation(observation, now);
    }
    this.state = this.pinched ? 'holding' : 'ready';
    return this.pinched && Math.max(this.lastPosition, this.lastPose) === now;
  }
}
