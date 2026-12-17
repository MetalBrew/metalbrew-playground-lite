import { Matrix4, Vector3 } from 'three';
import { writeTarget } from './target-pose.js';

export const handKeys = ['ABCDEFGHIJKLM', 'NOPQRSTUVWXYZ'];
export const tap = { mm: 5, degrees: 2 };
export const hold = { mm: 100, degrees: 45, delay: 250 };

const bindings = new Map();
handKeys.forEach((keys, side) => {
  for (let i = 0; i < keys.length; i++) {
    bindings.set('Key' + keys[i], { side, axis: Math.floor(i / 2), sign: i % 2 ? 1 : -1 });
  }
});

const axis = new Vector3(), rotation = new Matrix4(), matrix = new Matrix4();
function offsetPose(pose, [x, y, z, rx, ry, rz]) {
  matrix.set(...pose[0], ...pose[1], ...pose[2], ...pose[3]);
  axis.set(rx, ry, rz);
  const angle = axis.length();
  // Rotate about the wrist origin along world axes, independently of translation.
  if (angle) matrix.premultiply(rotation.makeRotationAxis(axis.normalize(), angle * Math.PI / 180));
  matrix.setPosition(pose[0][3] + x / 1000, pose[1][3] + y / 1000, pose[2][3] + z / 1000);
  return writeTarget(matrix, pose.map(row => row.slice()));
}

export function createKeyboardMotion({ currentTarget, target, grip }) {
  const held = new Map();
  const offsets = handKeys.map(() => new Float64Array(6));
  let frame = 0;

  function move(side) {
    const delta = offsets[side];
    if (!delta.some(Boolean)) return;
    const pose = currentTarget(side);
    if (pose) target(side, offsetPose(pose, delta));
    delta.fill(0);
  }

  function advance(now) {
    for (const [binding, start] of held) {
      if (now <= start) continue;
      const { side, axis, sign } = binding;
      offsets[side][axis] += sign * (axis < 3 ? hold.mm : hold.degrees) * (now - start) / 1000;
      held.set(binding, now);
    }
    move(0);
    move(1);
  }

  function tick() {
    advance(performance.now());
    frame = requestAnimationFrame(tick);
  }

  return {
    has: code => bindings.has(code),
    press(code) {
      const binding = bindings.get(code);
      const { side, axis, sign } = binding;
      if (axis === 6) { grip(side); return; }
      offsets[side][axis] = sign * (axis < 3 ? tap.mm : tap.degrees);
      move(side);
      held.set(binding, performance.now() + hold.delay);
      if (!frame) frame = requestAnimationFrame(tick);
    },
    release(code) {
      const binding = bindings.get(code);
      if (!held.has(binding)) return;
      // Account for the fraction of a frame between the last tick and keyup.
      advance(performance.now());
      held.delete(binding);
      if (!held.size) { cancelAnimationFrame(frame); frame = 0; }
    },
    clear() {
      held.clear();
      cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}
