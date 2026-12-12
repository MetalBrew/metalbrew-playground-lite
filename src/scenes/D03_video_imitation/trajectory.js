import { quinticEase } from '../../pose-transition.js';

function softPenalty(value, reference, strength) {
  return Math.sign(value) * Math.max(0, Math.abs(value) - reference) * strength / (1 + strength);
}

export async function smoothVideoTrajectory({ angles, frames, rate }, joints, correct, progress) {
  const width = joints.length, result = new Float32Array(angles.length);
  const series = () => new Float64Array(frames);
  const speed = series(), acceleration = series(), pose = series();
  const velocityCost = series(), accelerationCost = series(), previousV = series(), previousA = series();
  const radius = Math.round(rate * .15), step = 1 / 20, iterations = 128;
  const velocityWeight = 64, accelerationWeight = 128;
  for (let j = 0; j < width; j++) {
    const torso = /^(head|waist)_/.test(joints[j]);
    for (let i = 0; i < frames; i++) {
      let low = Infinity, high = -Infinity;
      for (let k = Math.max(0, i - radius); k <= Math.min(frames - 1, i + radius); k++) {
        const value = angles[k * width + j];
        low = Math.min(low, value);
        high = Math.max(high, value);
      }
      const detail = 1 / (1 + ((high - low) / .3) ** 2);
      speed[i] = (torso ? 1.5 : 4) * (1 + .25 * detail) / rate;
      acceleration[i] = (torso ? 10 : 35) * (1 + .7 * detail) / (rate * rate);
    }
    velocityCost.fill(0); accelerationCost.fill(0); previousV.fill(0); previousA.fill(0);
    for (let pass = 0; pass <= iterations; pass++) {
      for (let i = 0; i < frames; i++) pose[i] = angles[i * width + j];
      for (let i = 1; i < frames; i++) {
        pose[i - 1] += velocityCost[i];
        pose[i] -= velocityCost[i];
        if (i < frames - 1) {
          pose[i - 1] -= accelerationCost[i];
          pose[i] += 2 * accelerationCost[i];
          pose[i + 1] -= accelerationCost[i];
        }
      }
      if (frames <= 3) pose.fill(pose.reduce((sum, value) => sum + value, 0) / frames);
      else {
        pose[0] = pose[1] = (pose[0] + pose[1]) / 2;
        pose[frames - 1] = pose[frames - 2] = (pose[frames - 1] + pose[frames - 2]) / 2;
      }
      if (pass === iterations) break;
      const momentum = pass / (pass + 3);
      for (let i = 1; i < frames; i++) {
        const v = softPenalty(velocityCost[i] + step * (pose[i] - pose[i - 1]), step * speed[i], velocityWeight / step);
        velocityCost[i] = v + momentum * (v - previousV[i]);
        previousV[i] = v;
        if (i < frames - 1) {
          const a = softPenalty(accelerationCost[i] + step * (pose[i + 1] - 2 * pose[i] + pose[i - 1]), step * acceleration[i], accelerationWeight / step);
          accelerationCost[i] = a + momentum * (a - previousA[i]);
          previousA[i] = a;
        }
      }
    }
    for (let i = 0; i < frames; i++) result[i * width + j] = pose[i];
    if (progress && j % 8 === 7) await progress(.1 * (j + 1) / width);
  }
  const poseAt = createTrackSampler({ angles: result, frames, rate }, 0, new Float64Array(width));
  const samples = Math.ceil((frames - 1) * 100 / rate);
  const changed = new Uint8Array(samples + 1);
  function adjust(k) {
    const center = Math.min(frames - 1, k * rate / 100), q = poseAt(center / rate), adjusted = correct(q);
    if (!adjusted) return false;
    for (let i = Math.max(0, Math.ceil(center - 3)); i <= Math.min(frames - 1, center + 3); i++) {
      const distance = Math.max(0, Math.abs(i - center) - .5);
      const weight = Math.exp(-distance * distance / 2);
      for (let j = 0; j < width; j++) result[i * width + j] += weight * (adjusted[j] - q[j]);
    }
    return true;
  }
  const reach = Math.ceil(5 * 100 / rate);
  for (let k = 0; k <= samples; k++) {
    if (progress && k % 16 === 0) await progress(.1 + .7 * k / (samples + 1));
    if (adjust(k)) changed.fill(1, Math.max(0, k - reach), k + 1);
  }
  let checked = 0;
  for (let k = samples; k >= 0; k--) {
    if (!changed[k]) continue;
    if (progress && checked++ % 16 === 0) await progress(1 - .2 * k / (samples + 1));
    adjust(k);
  }
  if (frames > 1) {
    result.copyWithin(0, width, 2 * width);
    result.copyWithin((frames - 1) * width, (frames - 2) * width, (frames - 1) * width);
  }
  return result;
}

export function createTrackSampler({ angles, frames, rate }, start, target) {
  const width = target.length, end = (frames - 1) / rate;
  const ramp = start > 0 ? Math.min(.16, Math.max(0, end - start) / 6) : 0;
  return (time) => {
    const elapsed = time - start;
    let aligned = time;
    if (ramp && elapsed < ramp) {
      const x = elapsed / ramp;
      aligned = start + elapsed * x * x * (1 - x / 2);
    } else if (ramp && elapsed < 6 * ramp) {
      aligned -= ramp / 2 * (1 - quinticEase((elapsed - ramp) / (5 * ramp)));
    }
    const frame = Math.min(aligned * rate, frames - 1);
    const i = Math.floor(frame), u = frame - i;
    const a = Math.max(0, i - 1) * width, b = i * width;
    const c = Math.min(i + 1, frames - 1) * width, d = Math.min(i + 2, frames - 1) * width;
    const wa = (1 - u) ** 3 / 6, wc = (1 + 3 * u + 3 * u * u - 3 * u ** 3) / 6, wd = u ** 3 / 6;
    for (let j = 0; j < width; j++) {
      const q = angles[b + j];
      target[j] = q + wa * (angles[a + j] - q) + wc * (angles[c + j] - q) + wd * (angles[d + j] - q);
    }
    return target;
  };
}
