import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { Matrix, SingularValueDecomposition } from 'ml-matrix';

const palmJoints = [0, 5, 9, 13, 17];
const cropJoints = [0, 1, 2, 3, 5, 6, 9, 10, 13, 14, 17, 18];
export const fingerChains = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]];
const boneLengths = [[.38, .30, .27], [.48, .29, .22], [.55, .34, .24], [.51, .32, .23], [.39, .24, .22]];
const palmShape = [[.02, -.58], [-.50, .42], [-.16, .48], [.17, .44], [.50, .32]]
  .map(([x, y]) => new Vector3(x, y, 0));
const nominalPalmWidth = .075;
const focalLength = .5 / Math.tan(MathUtils.degToRad(62 / 2));
const poseAcquireQuality = .42;
const poseKeepQuality = .31;
export const gripThresholds = { engage: .64, release: .41 };

const ramp = (value, from, to) => MathUtils.smoothstep(value, from, to);
const pointOK = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
const borderWeight = ({ x, y }) => ramp(Math.min(x, 1 - x, y, 1 - y), -.03, .045);
const weightedCenter = (points, weights, total) => points.reduce(
  (center, point, i) => center.addScaledVector(point, weights[i] / total), new Vector3(),
);

function palmDimensions(points) {
  const knuckles = points[5].clone().add(points[9]).add(points[13]).add(points[17]).multiplyScalar(.25);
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
  if (!Number.isFinite(requiredGainSquared) || requiredGainSquared <= 1 || imageSpan < .025) return 1;
  const foreshortening = 1 - Math.min(across.length(), along.length()) / Math.max(across.length(), along.length());
  const depthEvidence = Math.sqrt(Math.abs(depthDifference)) / imageSpan;
  const strength = ramp(foreshortening, .23, .49) * ramp(depthEvidence, .10, .21);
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
  const x = [], y = [];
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
  const cov = new Matrix(['x', 'y', 'z'].map((a) => ['x', 'y', 'z'].map((b) => (
    weights.reduce((sum, weight, i) => sum + weight * source[i][a] * centered[i][b], 0)
  ))));
  const { leftSingularVectors: u, rightSingularVectors: v, diagonal } = new SingularValueDecomposition(cov);
  if (diagonal[1] < .12 * diagonal[0] || diagonal[1] < 1e-5) return null;
  const rotation = v.mmul(u.transpose());
  const axisX = new Vector3(...rotation.getColumn(0));
  const axisY = new Vector3(...rotation.getColumn(1));
  const axisZ = new Vector3().crossVectors(axisX, axisY);
  const quaternion = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(axisX, axisY, axisZ)).normalize();
  const rotated = source.map((point) => point.applyQuaternion(quaternion));
  const { dot, energy } = weights.reduce((sum, weight, i) => ({
    dot: sum.dot + weight * rotated[i].dot(centered[i]),
    energy: sum.energy + weight * rotated[i].lengthSq(),
  }), { dot: 0, energy: 0 });
  const scale = dot / energy;
  if (scale < .025 || scale > .55) return null;
  const center = targetCenter.sub(sourceCenter.applyQuaternion(quaternion).multiplyScalar(scale));
  const errors = palmShape.map((point, i) => point.clone().applyQuaternion(quaternion).multiplyScalar(scale)
    .add(center).distanceTo(target[i]) / scale);
  return { center, quaternion, scale, errors };
}

function palmPose(points, landmarks, score, depthGain) {
  const target = palmJoints.map((i) => {
    const { x, y, z } = points[i];
    return new Vector3(x, y, z * depthGain);
  });
  const weights = palmJoints.map((i) => borderWeight(landmarks[i]) * (i === 0 ? 1.25 : 1));
  const initial = fitSimilarity(target, weights);
  if (!initial) return null;
  const robust = weights.map((weight, i) => weight / (1 + (initial.errors[i] / .19) ** 2));
  const fit = fitSimilarity(target, robust);
  if (!fit) return null;
  const residual = fit.errors.reduce((sum, error, i) => sum + weights[i] * Math.min(error, .45), 0)
    / weights.reduce((sum, weight) => sum + weight, 0);
  const imageSpan = Math.hypot(
    Math.max(...target.map((p) => p.x)) - Math.min(...target.map((p) => p.x)),
    Math.max(...target.map((p) => p.y)) - Math.min(...target.map((p) => p.y)),
  );
  const quality = score * (1 - ramp(residual, .075, .26)) * ramp(imageSpan, .035, .085);
  const metresPerImageWidth = nominalPalmWidth / fit.scale;
  const position = new Vector3(fit.center.x, fit.center.y, -focalLength).multiplyScalar(metresPerImageWidth);
  return { ...fit, position, quality };
}

function fingertipApex(tips, weights) {
  const costs = tips.map((tip) => tips.reduce(
    (sum, other, i) => sum + weights[i] * Math.min(tip.distanceToSquared(other), .72 ** 2), 0,
  ));
  const seed = tips[costs.indexOf(Math.min(...costs))];
  const clusterWeights = weights.map((weight, i) => weight * (1 - ramp(tips[i].distanceTo(seed), .55, .85)));
  const total = clusterWeights.reduce((sum, weight) => sum + weight, 0);
  return weightedCenter(tips, clusterWeights, total);
}

function radialDistance(point, apex, axis) {
  const offset = point.clone().sub(apex);
  return Math.sqrt(Math.max(0, offset.lengthSq() - offset.dot(axis) ** 2));
}

function convergenceScore(pairContraction, radialContraction) {
  const logit = -1.5 + 8.3 * MathUtils.clamp(pairContraction, -.25, .35)
    + 8.8 * MathUtils.clamp(radialContraction, -.20, .40);
  return 1 / (1 + Math.exp(-logit));
}

function fingerEvidence(points, landmarks, palm, handScore) {
  const { along, across } = palm;
  const scale = Math.max(along.length(), across.length());
  if (scale < .022) return { votes: [], closure: null };
  const fingers = fingerChains.map((chain, i) => {
    const joints = chain.map((j) => points[j].clone().sub(points[0]).divideScalar(scale));
    const consistency = joints.slice(1).map((joint, k) => {
      const ratio = joint.distanceTo(joints[k]) / boneLengths[i][k];
      return ramp(ratio, .25, .57) * (1 - ramp(ratio, 1.65, 2.60));
    });
    const inFrame = Math.min(...chain.map((j) => borderWeight(landmarks[j])));
    const reliability = handScore * inFrame * (.30 + .70 * Math.min(...consistency));
    const [base, middle, , tip] = joints;
    return { base, middle, tip, reliability, pairContraction: 0, pairWeight: 0 };
  });
  const reliabilityWeights = fingers.map(({ reliability }) => reliability >= .30 ? reliability ** 2 : 0);
  const total = reliabilityWeights.reduce((sum, weight) => sum + weight, 0);
  if (fingers.filter(({ reliability }) => reliability >= .30).length < 3 || total < .56) {
    const votes = fingers.map(({ reliability }) => ({ reliability, closure: 0 }));
    return { votes, closure: null };
  }

  const apex = fingertipApex(fingers.map(({ tip }) => tip), reliabilityWeights);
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
    separatedTip = Math.max(separatedTip, radius * MathUtils.clamp((reliability - .36) / .37, 0, 1));
    const closure = pairWeight ? Math.min(convergenceScore(pairContraction / pairWeight, contraction),
      1 - ramp(radius, .26, .74)) : 0;
    return { reliability, closure };
  });

  const palmLength = along.clone().divideScalar(scale);
  const palmProjection = MathUtils.clamp(apex.dot(palmLength) / Math.max(.001, palmLength.lengthSq()), 0, 1);
  const clearance = apex.distanceTo(palmLength.multiplyScalar(palmProjection));
  const extension = Math.max(ramp(clearance, .13, .42), ramp(apex.length(), .72, 1.15));
  const forwardEvidence = Math.max(ramp(axialAdvance, -.17, .08), ramp(meanPairContraction, .10, .24));
  const fistGuard = MathUtils.lerp(extension, 1, ramp(straightness, -.46, .02)) * forwardEvidence;
  const closure = Math.min(convergenceScore(meanPairContraction, radialContraction) * fistGuard,
    1 - ramp(separatedTip, .90, 1.30));
  return { votes, closure };
}

export function measureHand(hand, width, height, previous) {
  if (!hand || !Number.isFinite(hand.score) || hand.landmarks.length !== 21 || !hand.landmarks.every(pointOK) || !width || !height) return null;
  const aspect = height / width;
  const { landmarks, score } = hand;
  const matchingFrame = previous?.width === width && previous?.height === height;
  const depthScale = cropWidth(matchingFrame ? previous.landmarks : landmarks, aspect);
  const wristZ = landmarks[0].z;
  const points = landmarks.map(({ x, y, z }) => new Vector3(.5 - x, (.5 - y) * aspect, (wristZ - z) * depthScale));
  const palm = palmDimensions(points);
  const pose = palmPose(points, landmarks, score, palmDepthGain(palm));
  return { quality: 0, ...pose, ...fingerEvidence(points, landmarks, palm, score) };
}

const smoothing = (frequency, seconds) => 1 - Math.exp(-2 * Math.PI * frequency * seconds);

function nearbyPose(position, rotation, sample, seconds, tolerance = 1) {
  return position.distanceTo(sample.position) <= tolerance * (.065 + 1.7 * seconds)
    && rotation.angleTo(sample.quaternion) <= tolerance * (.50 + 8 * seconds);
}

export class RelativeHandControl {
  translation = new Vector3();
  rotation = new Quaternion();
  translationDirection = new Vector3(1, 1, 1);
  rotationDirection = new Vector3(1, 1, 1);
  state = 'waiting';
  pose = null;
  poseCandidate = null;
  anchor = null;
  pinched = false;
  keyboardMode = false;
  keyHeld = false;
  evidence = null;
  lastPose = -Infinity;
  lastFrame = -Infinity;
  frameInterval = 0;
  velocity = new Vector3();

  get gripped() {
    return this.keyboardMode ? this.keyHeld : this.pinched;
  }

  setKeyboardMode(enabled) {
    if (this.keyboardMode === enabled) return;
    this.keyboardMode = enabled;
    this.keyHeld = false;
    this.anchor = null;
    if (this.pose) this.state = this.gripped ? 'holding' : 'ready';
  }

  setKeyHeld(held) {
    if (!this.keyboardMode || this.keyHeld === held) return;
    this.keyHeld = held;
    this.anchor = null;
    if (this.pose) this.state = this.gripped ? 'holding' : 'ready';
  }

  setDirection(motion, axis, reversed) {
    const direction = motion === 'rotation' ? this.rotationDirection : this.translationDirection;
    direction.setComponent(axis, reversed ? -1 : 1);
    if (this.anchor) this.setAnchor();
  }

  resetCube() {
    this.translation.set(0, 0, 0);
    this.rotation.identity();
    if (this.anchor) this.setAnchor();
  }

  resetTracking(state = 'waiting') {
    this.state = state;
    this.anchor = this.pose = this.poseCandidate = this.evidence = null;
    this.pinched = this.keyHeld = false;
    this.lastPose = this.lastFrame = -Infinity;
    this.frameInterval = 0;
    this.velocity.set(0, 0, 0);
  }

  setAnchor() {
    this.anchor = {
      position: this.pose.position.clone(),
      inverse: this.pose.quaternion.clone().invert(),
      translation: this.translation.clone(),
      rotation: this.rotation.clone(),
    };
  }

  tick(now) {
    if (this.pose && now - this.lastPose > Math.max(650, 4 * this.frameInterval)) {
      this.anchor = this.pose = null;
      this.state = 'lost';
    }
    return this.state;
  }

  updateGesture(closure, now) {
    if (this.evidence && now - this.evidence.last > Math.max(220, 2.6 * this.frameInterval)) {
      this.evidence = null;
    }
    if (closure == null) return;
    const threshold = this.pinched ? gripThresholds.release : gripThresholds.engage;
    const changed = this.pinched ? closure <= threshold : closure >= threshold;
    if (!changed) {
      this.evidence = null;
      return;
    }
    if (!this.evidence) {
      this.evidence = { since: now, last: now };
      return;
    }
    this.evidence.last = now;
    const strong = this.pinched ? closure < .23 : closure > .81;
    const dwell = strong ? 24 : this.pinched ? 36 : 52;
    if (now - this.evidence.since >= dwell) {
      this.pinched = !this.pinched;
      this.evidence = null;
      if (!this.keyboardMode) this.anchor = null;
    }
  }

  updatePose(sample, now) {
    const elapsed = now - this.lastPose;
    const bridge = Math.max(180, 2.6 * this.frameInterval);
    const continuous = this.pose && elapsed <= bridge;
    if (!sample || sample.quality < poseKeepQuality) {
      this.poseCandidate = null;
      return false;
    }

    const { position, quaternion, quality } = sample;
    const seconds = elapsed / 1000;
    if (continuous && !nearbyPose(this.pose.rawPosition, this.pose.rawRotation, sample, seconds)) return false;

    if (!continuous) {
      if (quality < poseAcquireQuality) {
        const previous = this.poseCandidate;
        if (!previous || now - previous.time > bridge || !nearbyPose(
          previous.position, previous.quaternion, sample, (now - previous.time) / 1000, .65,
        )) {
          this.poseCandidate = { position, quaternion, time: now };
          return false;
        }
      }
      this.pose = {
        position: position.clone(), quaternion: quaternion.clone(),
        rawPosition: position.clone(), rawRotation: quaternion.clone(),
      };
      this.anchor = null;
      this.velocity.set(0, 0, 0);
    } else {
      const dt = MathUtils.clamp(seconds, .008, .10);
      const motion = position.clone().sub(this.pose.rawPosition).divideScalar(Math.max(seconds, .008));
      this.velocity.lerp(motion, smoothing(1.5, dt));
      const speed = Math.hypot(this.velocity.x, this.velocity.y);
      const turn = this.pose.rawRotation.angleTo(quaternion) / Math.max(seconds, .008);
      const gain = .60 + .40 * quality;
      const xy = smoothing(gain * (2.5 + Math.min(10, speed * 14)), dt);
      const z = smoothing(gain * (1.65 + Math.min(9, Math.abs(this.velocity.z) * 16)), dt);
      this.pose.position.x = MathUtils.lerp(this.pose.position.x, position.x, xy);
      this.pose.position.y = MathUtils.lerp(this.pose.position.y, position.y, xy);
      this.pose.position.z = MathUtils.lerp(this.pose.position.z, position.z, z);
      this.pose.quaternion.slerp(quaternion, smoothing(gain * (2.7 + Math.min(10, turn * .95)), dt));
      this.pose.rawPosition.copy(position);
      this.pose.rawRotation.copy(quaternion);
    }
    this.poseCandidate = null;
    this.lastPose = now;
    return true;
  }

  update(sample, now) {
    this.tick(now);
    const interval = now - this.lastFrame;
    if (interval > 0 && interval <= 650) {
      this.frameInterval = this.frameInterval ? MathUtils.lerp(this.frameInterval, interval, .16) : interval;
    }
    this.lastFrame = now;

    this.updateGesture(sample?.closure, now);
    const freshPose = this.updatePose(sample, now);
    if (!this.pose) return;
    this.state = this.gripped ? 'holding' : 'ready';
    if (!freshPose || !this.gripped || (!this.keyboardMode && this.evidence)) return;

    if (!this.anchor) this.setAnchor();
    this.translation.copy(this.pose.position).sub(this.anchor.position)
      .multiply(this.translationDirection).add(this.anchor.translation);
    this.rotation.copy(this.pose.quaternion).multiply(this.anchor.inverse);
    const { x, y, z, w } = this.rotation;
    this.rotation.set(x * this.rotationDirection.x, y * this.rotationDirection.y, z * this.rotationDirection.z, w)
      .multiply(this.anchor.rotation).normalize();
  }
}
