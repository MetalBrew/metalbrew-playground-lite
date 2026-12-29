import test from 'node:test';
import assert from 'node:assert/strict';
import { editLayout } from '../../src/workspace/layout.js';
import {
  recordingSelected,
  ruaCapabilities,
  turnCapabilities,
  validateCapabilities,
} from '../../src/workspace/rua-capabilities.js';
import { createHarness } from '../../src/create/rua/harness.js';

test('RUA defaults are per robot and settings follow layout edits', () => {
  const config = { ruaCapabilities: { Cyan: { ik: 'off', cameras: { left: { depth: false } } } } };
  validateCapabilities(config);
  assert.deepEqual(ruaCapabilities(config, 'Amber'), {
    ik: 'keyik',
    recording: true,
    cad: true,
    gripDetection: true,
    autoObserve: true,
    team: true,
  });
  const defaults = ruaCapabilities(config, 'Cyan');
  assert.equal(defaults.ik, 'off');
  assert.ok(recordingSelected(defaults, 'left', 'sim'));
  assert.ok(!recordingSelected(defaults, 'external/Top', 'sim'));
  assert.ok(recordingSelected(defaults, 'external/Top', 'real'));
  assert.ok(!recordingSelected({ recordCameras: { 'external/Top': false } }, 'external/Top', 'real'));
  for (const invalid of [
    { recordCameras: { other: true } },
    { camera: false },
    { ik: 'policyik' },
    { cameras: { top: {} } },
    { models: { cup: {} } },
  ])
    assert.throws(() => validateCapabilities({ ruaCapabilities: { Cyan: invalid } }));
  const renamed = editLayout(config, { action: 'edit', id: 'Cyan', name: 'New' });
  assert.deepEqual(renamed.ruaCapabilities, { New: config.ruaCapabilities.Cyan });
  assert.equal(editLayout(renamed, { action: 'remove', id: 'New' }).ruaCapabilities, undefined);
});

test('A turn snapshots model descriptions, enabled channels and camera access before starting the worker', () => {
  const config = {
    models: { part: { description: 'Original' }, other: {} },
    ruaCapabilities: { Cyan: { cameras: { left: { depth: false } }, models: { other: false } } },
  };
  const camera = { id: 'Top', enabled: true };
  const nodes = { access: () => [camera], visible: () => [], onboard: () => [] };
  const capabilities = turnCapabilities(config, 'Cyan', nodes);
  camera.enabled = false;
  config.models.part.description = 'Updated';
  config.ruaCapabilities.Cyan.cameras.left.depth = true;
  assert.deepEqual(capabilities.external, ['Top']);
  assert.deepEqual(capabilities.descriptions, { part: 'Original' });
  assert.equal(capabilities.cameras.left.depth, false);
  assert.deepEqual(turnCapabilities(config, 'Cyan', nodes).descriptions, { part: 'Updated' });
  const binding = { id: 'Cyan', backend: 'sim', project: 'scene' };
  const live = {
    project: { id: 'scene' },
    cameraNodes: nodes,
    status: () => ({ config, robots: [binding], backend: 'sim' }),
  };
  assert.throws(() => createHarness(live, new AbortController().signal, binding, {}), /相机|camera/);
});
