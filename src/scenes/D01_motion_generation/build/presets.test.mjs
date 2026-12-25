import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import { sourceModel, adaptFrames, travel } from '../../../authoring/motion-joints.js';
import { adaptSource } from '../studio/direct.js';
import { packageVersion } from '../studio/package-format.js';

test('D01 presets match the sources and the validated physics model', () => {
  const motions = JSON.parse(readFileSync(new URL('./motions.json', import.meta.url), 'utf8'));
  const root = new URL('../runtime/', import.meta.url);
  const scene = 'scenes/D01_motion_generation/';
  const presets = new URL('presets/', root);
  const resources = {};
  for (const file of ['physics.mjb', 'physics.json']) {
    const bytes = readFileSync(new URL(file, root));
    resources[scene + file] = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  }
  const names = readdirSync(presets).filter((name) => name.endsWith('.zip'));
  assert.deepEqual(
    names.sort(),
    Object.keys(motions)
      .map((id) => 'demo-' + id + '.zip')
      .sort(),
  );
  for (const [id, source] of Object.entries(motions)) {
    const bytes = readFileSync(new URL('demo-' + id + '.zip', presets));
    const files = unzipSync(bytes, { filter: (file) => file.name.endsWith('.json') });
    const { version, resources: hashes, report } = JSON.parse(strFromU8(files['preset.json']));
    assert.equal(version, packageVersion, id);
    assert.deepEqual(hashes, resources, id);
    assert.equal(strFromU8(files['motion.json']), JSON.stringify(source), id);
    assert.equal(report.passed, true, id);
    assert.equal(report.checks.tracking, 'passed', id);
  }
});

test('older single and dual gripper clips map to the same hand poses in JSON and NPZ', () => {
  const { robot } = JSON.parse(readFileSync(new URL('../runtime/physics.json', import.meta.url)));
  assert.equal(robot.end_effector, 'wuji_hand2');
  const { joint_names: joints } = robot;
  for (const sides of [['right'], ['left'], ['left', 'right']]) {
    const names = joints.slice(0, 19);
    const tracks = {};
    for (const side of ['right', 'left']) {
      if (sides.includes(side)) {
        const drive = 'dm_' + side + '_gripper_drive_joint';
        names.push(drive);
        tracks[drive] = [
          [0, 0],
          [1, travel],
        ];
      } else names.push(...joints.filter((name) => name.startsWith(side + '/')));
    }
    const original = sourceModel(names, robot);
    assert.deepEqual(original.joint_names, names);
    assert.equal(sourceModel(names.toReversed(), robot), null);
    const angles = original.home.map((v, i) => (names[i] in tracks ? travel : v));
    const pose = adaptFrames(names, angles, robot);
    const source = adaptSource(JSON.stringify({ duration: 1, loop: false, tracks }));
    const converted = JSON.parse(source).tracks;
    assert.equal(Object.keys(converted).length, sides.length * 15);
    assert.deepEqual(
      [...pose],
      joints.map((name, i) => converted[name]?.[1][1] ?? robot.home[i]),
    );
  }
});
