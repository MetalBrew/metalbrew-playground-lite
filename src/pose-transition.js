export function createPoseTransition(from, to, tolerance = 1e-6) {
  let distance = 0;
  for (let j = 0; j < from.length; j++) distance = Math.max(distance, Math.abs(to[j] - from[j]));
  if (distance <= tolerance) return null;
  return { from: from.slice(), to: to.slice(), duration: Math.min(1.5, .15 + 1.5 * distance), elapsed: 0 };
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
