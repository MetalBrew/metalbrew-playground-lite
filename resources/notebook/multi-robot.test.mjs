import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layout, editLayout } from '../../src/workspace/layout.js';
import { createPermission } from '../../src/create/permission.js';
import { createHarness } from '../../src/create/rua/harness.js';
import { pack, unpack } from '../workshop/archive.mjs';

test('layout supports an empty world, independent tools, stable IDs and ZIP round trips', () => {
  for (const invalid of [{ effector: 'hand' }, { effectors: ['gripper', 'hand'] }])
    assert.throws(() => layout(invalid), /robots/);
  const settings = {
    mode: 'workcell',
    robots: [{ id: 'Cyan', effector: 'hand' }],
    cameras: [{ robots: ['Cyan'] }],
  };
  const pair = editLayout(settings, { action: 'add', id: 'lift', model: 'semi_lv1_lift' });
  assert.deepEqual(
    layout(pair).map((r) => r.effector),
    ['hand', 'gripper'],
  );
  const moved = editLayout(pair, { action: 'place', id: 'lift', pos: [1, 0, 0], quat: [0, 0, 0, 1] });
  assert.notDeepEqual(pair.robots[1].pos, moved.robots[1].pos);
  const files = unpack(pack(new Map([['playground.json', JSON.stringify(moved)]])));
  assert.deepEqual(layout(JSON.parse(new TextDecoder().decode(files['playground.json']))), layout(moved));
  const single = editLayout(moved, { action: 'remove', id: 'Cyan' });
  assert.equal(single.robots[0].id, 'lift');
  assert.deepEqual(editLayout(single, { action: 'remove', id: 'lift' }).robots, []);
  assert.deepEqual(single.cameras[0].robots, []);
  assert.deepEqual(settings.cameras[0].robots, ['Cyan']);
  const changed = editLayout(pair, { action: 'edit', id: 'Cyan', effector: 'gripper' });
  assert.equal(changed.robots[0].id, 'Cyan');
  assert.deepEqual(changed.robots[1], pair.robots[1]);
  assert.equal(pair.robots[0].effector, 'hand');
  assert.equal(editLayout(pair, { action: 'edit', id: 'Cyan', name: 'New' }).robots[0].effector, 'hand');
  for (const spec of [
    { id: 'Cyan' },
    { id: 'a/b' },
    { model: 'unknown' },
    { pos: [1, NaN, 3] },
    { quat: [0, 0, 0, 0] },
    { model: 'semi_lv1_lift', effector: 'hand' },
  ]) {
    assert.throws(() => editLayout(pair, { action: 'add', ...spec }));
  }
});

test('all IDs are ordinary and editing a row preserves its color and lateral position', () => {
  let settings = { mode: 'workcell' };
  const [first] = layout(settings);
  assert.equal(first.id, 'Cyan');
  for (let i = 0; i < 14; i++) settings = editLayout(settings, { action: 'add' });
  for (const key of ['id', 'color']) assert.equal(new Set(settings.robots.map((r) => r[key])).size, 15);
  const robot = settings.robots[1];
  const updated = editLayout(settings, {
    action: 'edit',
    id: robot.id,
    name: 'main',
    model: 'semi_lv1_lift',
    effector: 'gripper',
  });
  assert.deepEqual(updated.robots[1].pos, [0, robot.pos[1], 0]);
  assert.equal(updated.robots[1].color, robot.color);
  assert.equal(updated.robots[1].id, 'main');
  assert.throws(() => editLayout(updated, { action: 'edit', id: 'main', name: 'Cyan' }));
  assert.throws(() => editLayout(updated, { action: 'add', color: 'red' }));
});

test('multi-device consent is scoped to the device object and the current task', async () => {
  const a = { id: 'R1', info: { id: 'a' } },
    b = { id: 'R2', info: { id: 'b' } };
  const prompts = [];
  const permission = createPermission(
    async (id) => {
      prompts.push(id);
      return id === 'R1 · a';
    },
    () => {},
  );
  permission.set('ask');
  permission.begin('agent', 'run', [a, b]);
  assert.equal(await permission.acquire(a, {}), true);
  assert.equal(await permission.acquire(a, {}), true);
  assert.equal(await permission.acquire(b, {}), false);
  assert.equal(await permission.acquire({ ...a }, {}), false);
  assert.deepEqual(prompts, ['R1 · a', 'R2 · b']);
  permission.begin('rua', '', b);
  assert.equal(await permission.acquire(b, {}), false);
  permission.set('full');
  permission.begin('rua', '', b);
  assert.equal(await permission.acquire(a, {}), false);
  assert.equal(await permission.acquire(b, {}), true);
  permission.end();
  assert.equal(permission.allowed(b), false);
});

test('RUA binding survives a focus change and fails closed after removal', async (t) => {
  let worker;
  globalThis.Worker = class {
    constructor() {
      worker = this;
    }
    postMessage() {}
    terminate() {}
  };
  t.after(() => {
    delete globalThis.Worker;
  });
  const status = {
    selected: 'left',
    backend: 'sim',
    robots: [
      { id: 'left', identity: 'first' },
      { id: 'right', identity: 'second' },
    ],
  };
  const calls = [];
  const live = {
    prepareRua: () => new Worker(),
    project: { id: 'demo' },
    status: () => status,
    execution: {},
    rua: async (_, binding) => calls.push(binding.id),
  };
  const binding = { project: 'demo', backend: 'sim', id: 'left', identity: 'first' };
  const signal = new AbortController().signal;
  assert.throws(() => createHarness(live, signal, { ...binding, project: 'other' }));
  const harness = createHarness(live, signal, binding, {});
  status.selected = 'right';
  const task = harness.python({ code: 'robot.state()' });
  const request = { data: { payload: '{"instance":"right"}' } };
  await worker.onmessage(request);
  status.robots[0] = { id: 'left', identity: 'replacement' };
  await worker.onmessage(request);
  await assert.rejects(task, /changed/);
  assert.deepEqual(calls, ['left']);
});

test('a checkpoint restores both controllers without retaining live mutable targets', async () => {
  const { saveController, restoreController } = await import('../../src/notebook/lab.js');
  const robots = [0.12, 0.27].map((liftTarget, i) => ({
    liftTarget,
    position: [i],
    targets: [[i]],
    command: new Float64Array([i]),
    period: 0.01,
    robot: {
      hold: new Float64Array([i]),
      checkpoint() {
        return { hold: this.hold };
      },
      restore({ hold }) {
        this.hold.set(hold);
      },
    },
  }));
  for (const slot of robots) slot.commands = [slot.command.subarray(0)];
  const saved = robots.map(saveController);
  for (const slot of robots) {
    slot.command[0] = slot.liftTarget = slot.position[0] = slot.targets[0][0] = slot.robot.hold[0] = 9;
  }
  for (const i of [1, 0]) {
    const slot = robots[i];
    restoreController(slot, saved[i]);
    assert.equal(slot.liftTarget, i ? 0.27 : 0.12);
    assert.equal(slot.commands[0][0], i);
    slot.command.set([i + 1]);
    assert.equal(slot.commands[0][0], i + 1);
    assert.deepEqual([slot.position[0], slot.targets[0][0], slot.robot.hold[0]], [i, i, i]);
    slot.targets[0][0] = 5;
    assert.equal(saved[i].targets[0][0], i);
  }
});
