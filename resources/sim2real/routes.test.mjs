import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { deviceRoutes } from '../../src/sim2real/routes.js';
import { createPermission } from '../../src/create/permission.js';

test('Only owners are interrupted and a cancelled acquisition releases its late lease', async (t) => {
  const permission = createPermission(assert.fail, assert.fail);
  const routes = deviceRoutes(
    () => permission,
    () => true,
  );
  const releases = [],
    started = Promise.withResolvers(),
    late = Promise.withResolvers();
  function connect(id, acquire) {
    const device = {
      id,
      async acquire() {
        this.lease = await acquire();
        return { lease: this.lease };
      },
      release(lease) {
        releases.push(lease);
      },
    };
    const { port } = routes.connectRoute(device);
    t.after(() => port.close());
    return { device, port };
  }
  t.after(routes.closeRoutes);
  const a = connect('A', () => 'first');
  const b = connect('B', () => {
    started.resolve();
    return late.promise;
  });
  permission.set('full');
  permission.begin('rua', '', [a.device, b.device]);
  async function acquire({ port }, session) {
    port.postMessage({ type: 'remote-request', op: 'acquire', request: 1, session });
    const [reply] = await once(port, 'message');
    return reply;
  }
  assert.equal((await acquire(a, 'active')).result.lease, 'first');
  const pending = acquire(b, 'waiting');
  await started.promise;
  const interrupted = [];
  routes.interruptOwned((session) => interrupted.push(session));
  assert.deepEqual(interrupted, ['active']);
  permission.end();
  late.resolve('second');
  assert.match((await pending).error, /interrupted/);
  routes.closeRoutes();
  assert.deepEqual(releases, ['second', 'first']);
});

test('gravity compensation requires support, a fresh grant and a matching live acknowledgement', async (t) => {
  const grant = createPermission(assert.fail, assert.fail);
  const routes = deviceRoutes(
    () => grant,
    () => true,
  );
  const joints = ['elbow'];
  let acquired = 0,
    exits = 0,
    result;
  const device = {
    id: 'test',
    info: {},
    async acquire(args) {
      assert.deepEqual(args, { joints });
      this.lease = ++acquired;
      return { lease: this.lease };
    },
    async release(lease, args) {
      assert.equal(lease, this.lease);
      assert.deepEqual(args, { lease, compensatedArm: 'right' });
      this.lease = null;
      return result();
    },
    async holdPosition(side) {
      assert.equal(side, 'right');
      this.compensatedArm = null;
      return true;
    },
    idle() {
      exits++;
    },
  };
  const { port } = routes.connectRoute(device);
  t.after(() => {
    port.close();
    routes.closeRoutes();
  });
  async function request() {
    grant.begin('user', '', device);
    port.postMessage({
      type: 'remote-request',
      request: 1,
      op: 'gravityCompensation',
      session: 'workspace',
      args: { side: 'right', joints },
    });
    return (await once(port, 'message'))[0];
  }
  assert.ok((await request()).error);
  assert.equal(acquired, 0);
  device.info.gravity_compensation = true;
  result = () => ({ compensatedArm: 'right' });
  assert.deepEqual((await request()).result, result());
  assert.equal(routes.routes.get(device).lease, null);
  assert.equal(exits, 0);
  device.compensatedArm = 'right';
  grant.end();
  async function hold(session) {
    port.postMessage({ type: 'remote-request', request: 2, op: 'hold', session, args: { side: 'right' } });
    return (await once(port, 'message'))[0];
  }
  assert.ok((await hold('different')).error);
  assert.equal((await hold('workspace')).result, true);
  assert.ok((await hold('workspace')).error);
  result = () => ({ compensatedArm: 'left' });
  assert.ok((await request()).error);
  result = () => {
    grant.end();
    return { compensatedArm: 'right' };
  };
  assert.ok((await request()).error);
  assert.equal(exits, 1);
});
