import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import loadMujoco from '@mujoco/mujoco';
import { msg } from '../../../locales/index.js';
import { loadRobotMotion } from '../motion.js';
import { decodeTrack, encodeTrack } from '../track.js';

const root = new URL('../runtime/', import.meta.url);
const robot = JSON.parse(
  readFileSync(new URL('../../D01_motion_generation/runtime/physics.json', import.meta.url)),
).robot;

test('video presets preserve joint angles and projected skeletons after NPZ editing', () => {
  const files = readdirSync(root).filter((file) => file.endsWith('.npz'));
  assert.ok(files.length);
  for (const file of files) {
    const track = decodeTrack(readFileSync(new URL(file, root)), robot);
    assert.equal(track.angles.length, track.frames * robot.joint_names.length);
    track.angles[0] += 0.001;
    const edited = decodeTrack(encodeTrack(track, robot), robot);
    assert.deepEqual(edited, track);
  }
});

test('video motion requires a readable archive, finite samples and matching joint order', () => {
  const bytes = readFileSync(new URL('rink.npz', root));
  assert.throws(() => decodeTrack(bytes.subarray(0, 20), robot));
  assert.throws(() => decodeTrack(bytes, { joint_names: robot.joint_names.toReversed() }));
  const track = decodeTrack(bytes, robot);
  track.angles[0] = NaN;
  assert.throws(() => decodeTrack(encodeTrack(track, robot), robot));
});

test('the hand mounts clear home, but a shoulder driven into the torso is rejected', async () => {
  const model = new URL('../../D01_motion_generation/runtime/', import.meta.url);
  const meta = JSON.parse(readFileSync(new URL('physics.json', model)));
  const bytes = readFileSync(new URL('physics.mjb', model));
  const mj = await loadMujoco();
  const qp = { dispose() {} };
  const motion = loadRobotMotion(mj, bytes, meta, qp);
  try {
    assert.equal(motion.count, 59);
    assert.deepEqual(motion.initialPositions, robot.home);
    motion.applyPose(motion.initialPositions);
    assert.ok(motion.snapshot().every(Number.isFinite));
  } finally {
    motion.dispose();
  }
  const shoulder = robot.joint_names.indexOf('right_shoulder_roll_joint');
  meta.initial.qpos[meta.controlled_q[shoulder]] = 0.35;
  assert.throws(() => loadRobotMotion(mj, bytes, meta, qp), { message: msg.imitation.initialCollision });
});
