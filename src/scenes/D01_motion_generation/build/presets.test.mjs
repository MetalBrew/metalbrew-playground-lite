import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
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
