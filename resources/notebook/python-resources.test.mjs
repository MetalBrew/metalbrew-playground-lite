import assert from 'node:assert/strict';
import test from 'node:test';
import { version } from 'pyodide';
import { createServer } from 'vite';

async function workspace(t, manifest = {}) {
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    plugins: [
      {
        name: 'python-test',
        enforce: 'pre',
        resolveId(id) {
          if (id === 'virtual:scene-resources') return id;
          if (id === '../sandbox/worker.js') return 'virtual:test-worker';
        },
        load(id) {
          if (id === 'virtual:test-worker') return 'export const sandboxWorker = globalThis.mockWorker';
          if (id === 'virtual:scene-resources')
            return 'export const scenes = {}; export default ' + JSON.stringify(manifest);
        },
      },
    ],
  });
  const globals = {
    self: globalThis,
    document: { documentElement: {} },
    location: new URL('http://localhost'),
  };
  Object.assign(globalThis, globals);
  t.after(async () => {
    await server.close();
    for (const name in globals) delete globalThis[name];
  });
  return server;
}

test('SIM, Python and Notebook downloads are staged and share only pristine bytes', async (t) => {
  const root = 'python/' + version + '/';
  const files = ['pyodide.asm.wasm', 'python_stdlib.zip', 'numpy-1.whl', 'ipython-1.whl', 'ipywidgets-1.whl'];
  const manifest = Object.fromEntries(files.map((name) => [root + name, { url: name, size: 1 }]));
  const server = await workspace(t, manifest);
  const { Downloads } = await server.ssrLoadModule('/src/scenes/downloads.js');
  const { pythonResources, simulationResources } = await server.ssrLoadModule('/src/notebook/environment.js');
  const environment = { workspace: true, mode: 'workcell', packages: ['numpy'] };
  assert.deepEqual(simulationResources(environment), { simulation: ['mujoco'] });
  assert.deepEqual(simulationResources({ ...environment, teleop: true }).ik, [
    'physics/keyik.mjb',
    'physics/keyik.json',
  ]);
  const keys = pythonResources(environment);
  assert.deepEqual(
    keys,
    files.slice(0, 3).map((name) => root + name),
  );

  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, { priority }) => {
    calls.push([url, priority]);
    if (url === files[2] && priority === 'low') return new Response(null, { status: 503 });
    return new Response(Uint8Array.of(42));
  });
  const host = new Downloads(() => assert.fail('background progress'));
  const sandbox = new Downloads(() => {});
  const first = sandbox.load([keys[0]]);
  host.prefetch(keys);
  host.prefetch(keys);
  const next = new Downloads(() => {});
  const [bytes] = await next.load(keys);
  assert.deepEqual(calls, [
    [files[0], 'auto'],
    [files[1], 'low'],
    [files[2], 'low'],
    [files[2], 'auto'],
  ]);
  bytes[0] = 0;
  assert.equal((await first)[0][0], 42);
  next.release(keys);
  assert.equal((await next.load(keys))[0][0], 42);
  assert.equal(calls.length, 4);

  const { serveAssets } = await server.ssrLoadModule('/src/sandbox/assets.js');
  const channel = new MessageChannel();
  const release = serveAssets(channel);
  t.after(() => {
    release();
    channel.port2.close();
  });
  const request = (key) => new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = ({ data }) => {
      if (data.downloading) return;
      port1.close();
      resolve(data);
    };
    channel.port2.postMessage(key, [port2]);
  });
  const [a, b] = await Promise.all([request(keys[0]), request(keys[0])]);
  a.bytes[0] = 0;
  assert.equal(b.bytes[0], 42);
  assert.equal((await request(keys[0])).bytes[0], 42);
  assert.equal((await request('private')).error, 'Unknown public asset');
  assert.equal(calls.length, 4);
});

test('only a ready, unused SIM Worker can be adopted, once, and REAL always starts fresh', async (t) => {
  const server = await workspace(t);
  const { setPerformanceMode } = await server.ssrLoadModule('/src/ui/performance-mode.js');
  const workers = [];
  globalThis.mockWorker = () => {
    const worker = {
      messages: [],
      postMessage(message) {
        this.messages.push(message);
      },
      terminate() {
        this.terminated = true;
      },
    };
    workers.push(worker);
    return worker;
  };
  t.after(() => {
    delete globalThis.mockWorker;
  });
  const { prepareSpare, createNotebookRuntime } = await server.ssrLoadModule('/src/notebook/runtime.js');
  const runtime = createNotebookRuntime({ packages: ['numpy'] });
  const start = () => runtime.connect(1, { message() {} }, { 'main.py': 'x = 42' });
  setPerformanceMode(true);
  start();
  prepareSpare();
  assert.equal(workers.length, 1);
  setPerformanceMode(false);
  assert.equal(workers.length, 1);
  prepareSpare();
  prepareSpare();
  assert.equal(workers.length, 2);
  const spare = workers[1];
  assert.deepEqual(spare.messages, [{ type: 'prepare' }]);
  spare.onmessage({ data: { type: 'prepared' } });
  start();
  assert.ok(workers[0].terminated);
  assert.equal(workers.length, 2);
  assert.equal(spare.messages[1].modules, undefined);
  assert.equal(spare.messages[1].files, undefined);
  runtime.send('run', { session: 'agent', files: { a: 'agent' } });
  assert.deepEqual(spare.messages.at(-1).files, { a: 'agent' });
  runtime.send('run');
  assert.equal(spare.messages.at(-1).files['main.py'], 'x = 42');
  const finished = (mounted) => spare.onmessage({ data: { id: 1, type: 'finished', session: 'workspace', mounted } });
  finished(false);
  runtime.send('run');
  assert.ok(spare.messages.at(-1).files);
  finished(true);
  runtime.send('run');
  assert.equal(spare.messages.at(-1).files, undefined);
  start();
  assert.ok(spare.terminated);
  assert.equal(workers.length, 3);
  prepareSpare();
  start();
  assert.ok(workers[3].terminated);
  assert.equal(workers.length, 5);
  prepareSpare();
  workers[5].onmessage({ data: { type: 'prepared' } });
  runtime.switchBackend({ backend: 'real', devices: [] }, {});
  assert.ok(workers[5].terminated);
  assert.equal(workers.length, 7);
  runtime.dispose();
  prepareSpare();
  const failed = workers.at(-1);
  failed.onerror(Error('initialization failed'));
  assert.ok(failed.terminated);
  start();
  assert.notEqual(workers.at(-1), failed);
  const active = workers.at(-1);
  for (const ready of [false, true]) {
    prepareSpare();
    const pending = workers.at(-1);
    assert.notEqual(pending, active);
    if (ready) pending.onmessage({ data: { type: 'prepared' } });
    setPerformanceMode(true);
    assert.ok(pending.terminated);
    assert.ok(!active.terminated);
    prepareSpare();
    setPerformanceMode(false);
    assert.equal(workers.at(-1), pending);
  }
  runtime.dispose();
});
