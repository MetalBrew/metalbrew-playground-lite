import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layout, editLayout } from '../../src/workspace/layout.js';
import { createPermission } from '../../src/create/permission.js';
import { createHarness } from '../../src/create/rua/harness.js';
import { createRemote } from '../../src/sim2real/worker.js';
import { pack, unpack } from '../workshop/archive.mjs';

test('layout supports an empty world, independent tools, stable IDs and ZIP round trips', () => {
  const settings = { mode: 'workcell', effector: 'hand' };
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
  assert.equal(settings.robots, undefined);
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
    project: { id: 'demo' },
    status: () => status,
    execution: {},
    rua: async (_, binding) => calls.push(binding.id),
  };
  const binding = { project: 'demo', backend: 'sim', id: 'left', identity: 'first' };
  const signal = new AbortController().signal;
  assert.throws(() => createHarness(live, signal, { ...binding, project: 'other' }));
  const harness = createHarness(live, signal, binding);
  status.selected = 'right';
  const task = harness.python({ code: 'robot.state()' });
  const request = { data: { payload: '{"instance":"right"}' } };
  await worker.onmessage(request);
  status.robots[0] = { id: 'left', identity: 'replacement' };
  await worker.onmessage(request);
  await assert.rejects(task, /changed/);
  assert.deepEqual(calls, ['left']);
});

test('REAL endpoints keep independent command leases, feedback and request IDs', async () => {
  const joints = ['elbow'];
  const connect = (id, angle) => {
    const sent = [];
    const robot = createRemote(
      (type, data) => sent.push({ type, ...structuredClone(data) }),
      { id, joints },
      { joints, qadr: [0], dofs: [0] },
    );
    robot.receive({ t: 1, joints: [[angle, 0, 0]] });
    return { robot, sent };
  };
  const a = connect('a', 0.1),
    b = connect('b', 0.2);
  const starts = [a, b].map(({ robot }) => robot.start(null, {}, true, null));
  for (const { robot, sent } of [b, a])
    robot.response({ request: sent[0].request, result: { lease: robot.info.id, joints, hands: [] } });
  await Promise.all(starts);
  a.robot.write([0.3]);
  b.robot.write([0.4]);
  a.robot.stop();
  assert.equal(b.robot.active, true);
  assert.equal(b.robot.joint('elbow')[0], 0.2);
  b.robot.stop();
  for (const { robot, sent } of [a, b]) {
    assert.equal(sent.at(-1).lease, robot.info.id);
    assert.ok(sent.filter((row) => row.value).every((row) => row.value.lease === robot.info.id));
  }
});

test('a checkpoint restores both controllers without retaining live mutable targets', async () => {
  const { saveController, restoreController } = await import('../../src/notebook/lab.js');
  const robots = [0.12, 0.27].map((liftTarget, i) => ({
    liftTarget,
    position: [i],
    targets: [[i]],
    commands: [[i]],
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
  const saved = robots.map(saveController);
  for (const slot of robots) {
    slot.liftTarget = slot.position[0] = slot.targets[0][0] = slot.robot.hold[0] = 9;
  }
  for (const i of [1, 0]) {
    const slot = robots[i];
    restoreController(slot, saved[i]);
    assert.equal(slot.liftTarget, i ? 0.27 : 0.12);
    assert.deepEqual([slot.position[0], slot.targets[0][0], slot.robot.hold[0]], [i, i, i]);
    slot.targets[0][0] = 5;
    assert.equal(saved[i].targets[0][0], i);
  }
});
