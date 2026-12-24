import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentTasks } from '../../src/notebook/tasks.js';

function runtime(backend = 'sim', confirm = async () => false) {
  const sent = [],
    released = [],
    listeners = new Set();
  const robots = ['Cyan', 'Amber'].map((id) => ({ id, identity: id + '-1' }));
  const devices = robots.map((info) => ({ info, id: info.id }));
  const project = {
    id: 'devices',
    files: new Map(),
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  const tasks = agentTasks({
    project,
    devices: () => devices,
    confirm,
    send(type, data) {
      sent.push({ type, ...data });
    },
    release(session) {
      released.push(session);
    },
  });
  function start(robot) {
    const signal = new AbortController().signal;
    const chat = robot ? { binding: { ...robot, backend, project: project.id } } : {};
    const ctx = tasks.begin(signal, chat, {
      status: () => ({ backend, ready: true, robots, selected: 'Cyan' }),
      ruaSession: (input) => input.action,
    });
    return { ...ctx, binding: chat.binding, end: () => tasks.end(signal) };
  }
  return { tasks, sent, released, start, listeners, robots, devices };
}

test('Concurrent Python runs keep output, cancellation and cleanup local to the originating turn', async () => {
  const { tasks, start, sent, released, listeners } = runtime();
  const a = start(),
    b = start();
  const first = a.runCode('x=1'),
    second = b.runCode('x=2');
  const [cyan, amber] = sent.map((m) => m.session);
  assert.notEqual(cyan, amber);
  assert.throws(() => a.runCode('x=3'));
  tasks.receive({ type: 'output', session: amber, text: 'two' });
  tasks.receive({ type: 'output', session: cyan, text: 'one' });
  a.stop();
  assert.equal(sent.at(-1).session, cyan);
  assert.equal(sent.at(-1).type, 'stop');
  a.end();
  a.end();
  assert.equal((await first).success, false);
  assert.equal(b.status().busy, true);
  assert.deepEqual(released, [cyan]);
  tasks.receive({ type: 'finished', session: cyan, success: true });
  tasks.receive({ type: 'finished', session: amber, success: true, mounted: true });
  assert.equal((await second).output, 'two');
  const next = b.runCode('print(x)');
  assert.equal(sent.at(-1).session, amber);
  assert.equal(sent.at(-1).files, undefined);
  tasks.dispose();
  assert.equal((await next).success, false);
  assert.equal(listeners.size, 0);
  assert.deepEqual(released, [cyan, amber]);
});

test('REAL RUA grants stay bound to the exact device and cannot authorize another chat', async () => {
  const { tasks, start, sent, robots, devices } = runtime('real');
  const a = start(robots[0]),
    b = start(robots[1]),
    c = start();
  await assert.rejects(a.rua('state', b.binding));
  const runs = [a.rua('state', a.binding), b.rua('state', b.binding), c.runCode('read()')];
  assert.deepEqual(
    sent.map((m) => m.target),
    ['Cyan', 'Amber', undefined],
  );
  assert.equal(sent[0].files, undefined);
  assert.equal(await a.permission.acquire(devices[0]), true);
  assert.equal(await a.permission.acquire(devices[1]), false);
  assert.equal(await b.permission.acquire(devices[1]), true);
  assert.equal(await c.permission.acquire(devices[0]), false);
  for (const { session } of sent)
    tasks.receive({ type: 'finished', session, success: true, reply: { ok: true } });
  await Promise.all(runs);
  a.end();
  assert.equal(a.permission.allowed(devices[0]), false);
  assert.equal(b.permission.allowed(devices[1]), true);
  robots[1].identity = 'replacement';
  await assert.rejects(b.rua('state', b.binding));
  tasks.dispose();
  assert.equal(b.permission.allowed(devices[1]), false);
});

test('Agent handoffs use REAL permission for the named device', async () => {
  const asked = [];
  const { start, tasks } = runtime('real', async (device, text) => {
    asked.push([device, text]);
    return true;
  });
  const agent = start();
  const input = { action: 'send', robot: 'Amber', text: 'inspect' };
  await assert.rejects(agent.ruaSession(input), /permission/);
  assert.equal(await agent.ruaSession({ action: 'list' }), 'list');
  agent.permission.set('ask');
  assert.equal(await agent.ruaSession(input), 'send');
  agent.permission.set('full');
  assert.equal(await agent.ruaSession(input), 'send');
  assert.deepEqual(asked, [['Amber · Amber', 'inspect']]);
  tasks.dispose();
});
