import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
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
