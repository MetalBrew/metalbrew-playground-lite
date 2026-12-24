import { quinticEase } from '../../simulation/pose-transition.js';

function videoLimits(name) {
  if (name.includes('/') || name.startsWith('dm_')) return [10, 115];
  if (name.includes('_wrist_')) return [7, 52];
  if (name.startsWith('waist_')) return [2.6, 11];
  if (name.startsWith('head_')) return [4, 22];
  return [5, 24];
}

export async function smoothVideoTrajectory({ angles, frames, rate }, joints, correct, progress) {
  const width = joints.length,
    result = new Float32Array(angles.length);
  const distance = new Int32Array(frames);
  let pose = new Float64Array(frames),
    filtered = new Float64Array(frames);
  for (let j = 0; j < width; j++) {
    const [velocity, accel] = videoLimits(joints[j]);
    const speed = velocity / rate,
      acceleration = accel / (rate * rate);
    for (let i = 0; i < frames; i++) pose[i] = angles[i * width + j];
    if (frames <= 3) pose.fill(pose.reduce((sum, value) => sum + value, 0) / frames);
    else {
      pose[0] = pose[1];
      pose[frames - 1] = pose[frames - 2];
    }
    for (let radius = 1; radius < frames - 2; radius++) {
      let lastViolation = -frames;
      for (let i = 1; i < frames - 1; i++) {
        const before = pose[i] - pose[i - 1],
          after = pose[i + 1] - pose[i];
        if (Math.max(Math.abs(before), Math.abs(after)) > speed || Math.abs(after - before) > acceleration)
          lastViolation = i;
        distance[i] = i - lastViolation;
      }
      if (lastViolation < 0) break;
      for (let i = frames - 3; i > 0; i--) distance[i] = Math.min(distance[i], distance[i + 1] + 1);
      let sum = pose[1];
      for (let k = 1; k <= radius; k++) sum += pose[k] + pose[1 + k];
      for (let i = 1; i < frames - 1; i++) {
        const weight = quinticEase(Math.max(0, 1 - distance[i] / (3 * radius)));
        filtered[i] = pose[i] + weight * (sum / (2 * radius + 1) - pose[i]);
        const left = i - radius,
          right = i + radius + 1;
        sum += pose[right >= frames - 1 ? 2 * frames - 3 - right : right] - pose[left < 1 ? 1 - left : left];
      }
      filtered[0] = filtered[1];
      filtered[frames - 1] = filtered[frames - 2];
      [pose, filtered] = [filtered, pose];
    }
    for (let i = 0; i < frames; i++) result[i * width + j] = pose[i];
    if (progress) await progress((0.1 * (j + 1)) / width);
  }
  const poseAt = createTrackSampler({ angles: result, frames, rate }, 0, new Float64Array(width));
  const samples = Math.ceil(((frames - 1) * 100) / rate);
  const changed = new Uint8Array(samples + 1);
  function adjust(k) {
    const center = Math.min(frames - 1, (k * rate) / 100),
      q = poseAt(center / rate),
      adjusted = correct(q);
    if (!adjusted) return false;
    for (let i = Math.max(0, Math.ceil(center - 3)); i <= Math.min(frames - 1, center + 3); i++) {
      const distance = Math.max(0, Math.abs(i - center) - 0.5);
      const weight = Math.exp((-distance * distance) / 2);
      for (let j = 0; j < width; j++) result[i * width + j] += weight * (adjusted[j] - q[j]);
    }
    return true;
  }
  const reach = Math.ceil((5 * 100) / rate);
  for (let k = 0; k <= samples; k++) {
    if (progress && k % 16 === 0) await progress(0.1 + (0.7 * k) / (samples + 1));
    if (adjust(k)) changed.fill(1, Math.max(0, k - reach), k + 1);
  }
  let checked = 0;
  for (let k = samples; k >= 0; k--) {
    if (!changed[k]) continue;
    if (progress && checked++ % 16 === 0) await progress(1 - (0.2 * k) / (samples + 1));
    adjust(k);
  }
  if (frames > 1) {
    result.copyWithin(0, width, 2 * width);
    result.copyWithin((frames - 1) * width, (frames - 2) * width, (frames - 1) * width);
  }
  return result;
}

export function createTrackSampler({ angles, frames, rate }, start, target) {
  const width = target.length,
    end = (frames - 1) / rate;
  const ramp = start > 0 ? Math.min(0.16, Math.max(0, end - start) / 6) : 0;
  return (time) => {
    const elapsed = time - start;
    let aligned = time;
    if (ramp && elapsed < ramp) {
      const x = elapsed / ramp;
      aligned = start + elapsed * x * x * (1 - x / 2);
    } else if (ramp && elapsed < 6 * ramp) {
      aligned -= (ramp / 2) * (1 - quinticEase((elapsed - ramp) / (5 * ramp)));
    }
    const frame = Math.max(0, Math.min(aligned * rate, frames - 1));
    const i = Math.floor(frame),
      u = frame - i;
    const a = Math.max(0, i - 1) * width,
      b = i * width;
    const c = Math.min(i + 1, frames - 1) * width,
      d = Math.min(i + 2, frames - 1) * width;
    const wa = (1 - u) ** 3 / 6,
      wc = (1 + 3 * u + 3 * u * u - 3 * u ** 3) / 6,
      wd = u ** 3 / 6;
    for (let j = 0; j < width; j++) {
      const q = angles[b + j];
      target[j] = q + wa * (angles[a + j] - q) + wc * (angles[c + j] - q) + wd * (angles[d + j] - q);
    }
    return target;
  };
}
