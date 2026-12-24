function jointMotionLimits(name) {
  if (name.startsWith('head_')) return { speed: Infinity, acceleration: 10 };
  if (name.startsWith('waist_')) return { speed: 1, acceleration: 2.5 };
  return { speed: 5, acceleration: name.includes('/') || name.startsWith('dm_') ? 50 : 2.5 };
}

export function createPoseTransition(from, to, joints) {
  let duration = 0;
  for (let j = 0; j < from.length; j++) {
    const distance = Math.abs(to[j] - from[j]);
    if (!distance) continue;
    const { speed, acceleration } = jointMotionLimits(joints[j]);
    duration = Math.max(duration, (1.875 * distance) / speed, Math.sqrt((5.774 * distance) / acceleration));
  }
  return duration ? { from: from.slice(), to: to.slice(), duration, elapsed: 0 } : null;
}

export function quinticEase(x) {
  return x * x * x * (10 + x * (-15 + 6 * x));
}

export function advancePoseTransition(transition, dt, target) {
  transition.elapsed += dt;
  const x = Math.min(1, transition.elapsed / transition.duration);
  const u = quinticEase(x);
  const { from, to } = transition;
  for (let j = 0; j < target.length; j++) target[j] = x === 1 ? to[j] : from[j] + u * (to[j] - from[j]);
  return x === 1;
}
