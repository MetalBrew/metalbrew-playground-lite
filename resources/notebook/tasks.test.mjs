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
    const controller = new AbortController();
    const { signal } = controller;
    const chat = robot ? { binding: { ...robot, backend, project: project.id } } : {};
    const errors = [];
    chat.task = { controller, stop: () => controller.abort(), controlError: (error) => errors.push(error) };
    const ctx = tasks.begin(signal, chat, {
      status: () => ({ backend, ready: true, robots, selected: 'Cyan' }),
      ruaSession: (input) => input.action,
    });
    return { ...ctx, signal, errors, binding: chat.binding, end: () => tasks.end(signal) };
  }
  return { tasks, sent, released, start, listeners, robots, devices };
}

test('Concurrent Python runs keep output, cancellation and cleanup local to the originating turn', async () => {
  const { tasks, start, sent, released, listeners } = runtime();
  const a = start(),
    b = start();
  const first = a.runCode('x=1'),
    second = b.runCode('x=2');
  assert.deepEqual(sent.map((m) => m.notebook), [false, false]);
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
  a.permission.set('full');
  b.permission.set('full');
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

test('a dedicated RUA turn holds no workspace subscription', () => {
  const { start, robots, listeners } = runtime();
  const rua = start(robots[0]);
  assert.equal(listeners.size, 0);
  rua.end();
});

test('Control loss returns the cause to global tools and stops only bound RUA turns', async () => {
  const { tasks, start, sent, robots, released } = runtime();
  const agent = start();
  const run = agent.runCode('move()');
  const { session } = sent.at(-1);
  const task = tasks.get(session);
  task.interruptControl('Cyan stopped from SIM');
  assert.equal(sent.at(-1).type, 'stop');
  assert.deepEqual(released, [session]);
  tasks.receive({ type: 'finished', session, stopped: true });
  const result = await run;
  assert.equal(result.success, false);
  assert.match(result.reason, /Cyan stopped from SIM/);
  assert.deepEqual(agent.errors, []);
  const next = agent.runCode('inspect()');
  tasks.receive({ type: 'finished', session, success: true });
  assert.equal((await next).success, true);
  task.interruptControl('Cyan disconnected');
  assert.equal(sent.at(-1).type, 'release-control');
  assert.match(agent.errors[0], /Cyan disconnected/);
  assert.equal(agent.signal.aborted, false);

  const rua = start(robots[0]);
  const pending = rua.rua('state', rua.binding);
  tasks.get(sent.at(-1).session).interruptControl('Cyan stopped');
  assert.equal(rua.signal.aborted, true);
  tasks.dispose();
  await assert.rejects(pending, /Interrupted/);
});

test('Revoking control interrupts a local bridge task without a global chat turn', async () => {
  const { tasks, sent, released } = runtime('real');
  const { signal } = new AbortController();
  const chat = { robots: new Map() };
  const agent = tasks.begin(signal, chat, { status: () => ({ ready: true, backend: 'real' }) });
  agent.permission.set('full');
  const run = agent.runCode('move()');
  const { session } = sent.at(-1);
  tasks.permissionFor(chat).revoke();
  assert.equal(sent.at(-1).type, 'stop');
  assert.deepEqual(released, [session]);
  tasks.receive({ type: 'finished', session, stopped: true });
  assert.match((await run).reason, /permission changed/);
  tasks.dispose();
});

test('REAL permission changes preserve the global turn and report the interruption reason', async () => {
  const { tasks, start, sent } = runtime('real');
  const agent = start();
  agent.permission.set('full');
  const run = agent.runCode('move()');
  const { session } = sent.at(-1);
  agent.permission.revoke();
  tasks.receive({ type: 'finished', session, success: true });
  const result = await run;
  assert.equal(result.success, false);
  assert.match(result.reason, /permission changed/);
  assert.equal(agent.signal.aborted, false);
  tasks.dispose();
});
