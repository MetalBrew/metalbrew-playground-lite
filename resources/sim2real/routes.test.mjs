import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { deviceRoutes } from '../../src/sim2real/routes.js';
import { createPermission } from '../../src/create/permission.js';

function setup(t) {
  const permission = createPermission(assert.fail, assert.fail);
  const routes = deviceRoutes(
    () => permission,
    () => true,
  );
  const calls = [];
  const device = {
    id: 'A',
    connection: { command: (frame) => calls.push(frame) },
    async enter() {
      if (!this.running) {
        this.running = true;
        this.run = 'one';
        calls.push('enter');
      }
      return { run: this.run, config: this.config };
    },
    async change(op, args) {
      calls.push([op, args]);
      if (op === 'configure') this.config = args;
      return { config: this.config };
    },
  };
  const { port } = routes.connectRoute(device);
  t.after(() => {
    port.close();
    routes.closeRoutes();
  });
  let request = 0;
  async function send(op, args = {}, session = 'work') {
    const reply = once(port, 'message');
    port.postMessage({ type: 'remote-request', request: ++request, session, op, args });
    return (await reply)[0];
  }
  return { permission, device, routes, port, calls, send };
}

test('reads remain idle, actions and configuration share RUN across executions', async (t) => {
  const { permission, device, port, calls, send, routes } = setup(t);
  assert.equal((await send('snapshot')).result, null);
  assert.ok((await send('start')).error);
  assert.equal(calls.length, 0);
  permission.begin('user', '', device);
  const config = { joints: ['arm'], kp: [0] };
  await send('configure', config);
  assert.deepEqual((await send('snapshot')).result, config);
  assert.equal((await send('start')).result.run, 'one');
  const owners = [];
  routes.interruptOwned((session) => owners.push(session));
  assert.deepEqual(owners, ['work']);
  for (const session of ['other', 'work'])
    port.postMessage({ type: 'remote-command', session, value: { rows: { arm: [1] } } });
  await send('commit', { cancel: false });
  permission.end();
  permission.begin('user', '', device);
  assert.deepEqual((await send('start', {}, 'next')).result.config, config);
  await send('commit', { cancel: true }, 'next');
  assert.deepEqual(calls, [
    'enter',
    ['configure', config],
    { rows: { arm: [1] }, run: 'one' },
    ['commit', { cancel: false }],
    ['commit', { cancel: true }],
  ]);
  assert.ok(device.running);
});

test('late RUN entry cannot authorize a cancelled execution', async (t) => {
  const { permission, device, routes, send, calls } = setup(t);
  const started = Promise.withResolvers(),
    late = Promise.withResolvers();
  device.enter = () => {
    started.resolve();
    return late.promise;
  };
  permission.begin('user', '', device);
  const reply = send('configure', { joints: ['arm'], kp: [0] });
  await started.promise;
  permission.end();
  late.resolve({});
  assert.ok((await reply).error);
  routes.interruptOwned(assert.fail);
  assert.deepEqual(calls, []);
});
