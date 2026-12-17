import { motion } from './lite-motion.js';

const frequency = 15.5;
const damping = frequency * .78;
const angularFrequency = Math.sqrt(frequency ** 2 - damping ** 2);
const impulseDecay = 12;
const impulseResponse = frequency ** 2 / ((impulseDecay - damping) ** 2 + angularFrequency ** 2);
const springPush = .25;
const geometryKeys = ['x', 'y', 'logWidth', 'logHeight'];

export function focusPose({ left, top, width, height }, appearance) {
  return { x: left + width / 2, y: top + height / 2, logWidth: Math.log(width), logHeight: Math.log(height), appearance };
}

export function focusGeometry({ x: centerX, y: centerY, logWidth, logHeight, appearance }) {
  return { centerX, centerY, width: Math.exp(logWidth), height: Math.exp(logHeight), appearance: Math.min(1, Math.max(0, appearance)) };
}

function advanceSpring(position, velocity, impulse, target, elapsed) {
  const phase = angularFrequency * elapsed;
  const decay = Math.exp(-damping * elapsed);
  const cosine = Math.cos(phase) * decay;
  const sine = Math.sin(phase) * decay / angularFrequency;
  const impulseRemaining = Math.exp(-impulseDecay * elapsed);
  let settled = true;
  for (const key of Object.keys(target)) {
    const response = impulse[key] * impulseResponse;
    const displacement = position[key] - target[key] - response;
    const speed = velocity[key] + impulseDecay * response;
    impulse[key] *= impulseRemaining;
    const remaining = impulse[key] * impulseResponse;
    position[key] = target[key] + displacement * (cosine + damping * sine) + speed * sine + remaining;
    velocity[key] = speed * (cosine - damping * sine) - displacement * frequency ** 2 * sine - impulseDecay * remaining;
    const units = key === 'appearance' ? 100 : key.startsWith('log') ? Math.exp(target[key]) : 1;
    if (Math.max(Math.abs(position[key] - target[key]), Math.abs(impulse[key])) * units > .15 || Math.abs(velocity[key]) * units > 3) settled = false;
  }
  return settled;
}

export function createFocusMotion(render, settle) {
  let position, velocity, impulse, target, follow, lastFrame, frame = 0;

  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
  }

  function animate(now) {
    frame = 0;
    const elapsed = Math.max(0, now - lastFrame) / 1000;
    lastFrame = Math.max(lastFrame, now);
    if (follow) target = follow();
    if (motion.reduced() || advanceSpring(position, velocity, impulse, target, elapsed)) {
      position = { ...target };
      for (const key of Object.keys(velocity)) velocity[key] = impulse[key] = 0;
      render(position);
      settle();
    } else {
      render(position);
      frame = requestAnimationFrame(animate);
    }
  }

  function retarget(next, { push = false, track } = {}) {
    const now = performance.now();
    if (frame && !motion.reduced()) advanceSpring(position, velocity, impulse, target, Math.max(0, now - lastFrame) / 1000);
    if (push) for (const key of geometryKeys) impulse[key] += (next[key] - target[key]) * springPush;
    target = next;
    follow = track;
    lastFrame = now;
    if (motion.reduced()) {
      stop();
      animate(now);
    } else if (!frame) {
      frame = requestAnimationFrame(animate);
    }
  }

  return {
    start(from, next) {
      stop();
      position = { ...from };
      velocity = { x: 0, y: 0, logWidth: 0, logHeight: 0, appearance: 0 };
      impulse = { ...velocity };
      target = from;
      render(position);
      retarget(next, { push: true });
    },
    retarget,
    stop,
  };
}
