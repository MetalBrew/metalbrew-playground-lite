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
