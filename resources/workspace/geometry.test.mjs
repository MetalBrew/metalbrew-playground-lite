import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as wait, setImmediate as tick } from 'node:timers/promises';
import { gzipSync, strToU8 } from 'fflate';
import { geometryPool, workerLimit } from '../../src/workspace/geometry-pool.js';
import { geometrySource } from '../../src/workspace/geometry.js';
import { publishFiles } from '../../src/workshop/optimize.js';
import { sourceStamp, readMesh } from '../../src/workspace/cad-cache.js';
import { cadCacheName, cadCacheSuffix, pack, checkPackage } from '../../resources/workshop/archive.mjs';

test('geometry workers grow on demand, share compiled code, isolate a crash and retire', async () => {
  assert.equal(workerLimit({ hardwareConcurrency: 24, deviceMemory: 16 }), 4);
  assert.equal(workerLimit({ hardwareConcurrency: 12, deviceMemory: 4 }), 2);
  assert.equal(workerLimit({ hardwareConcurrency: 1 }), 1);
  const workers = [];
  let loads = 0;
  const run = geometryPool({
    limit: 2,
    idle: 15,
    compile: async () => ({ id: ++loads }),
    create() {
      const worker = {
        history: [],
        postMessage(data) {
          this.history.push(data);
        },
        send(data) {
          this.onmessage({ data });
        },
        terminate() {
          this.stopped = true;
        },
      };
      workers.push(worker);
      return worker;
    },
  });
  const mesh = run({ path: 'a.stl' });
  assert.equal(workers.length, 1);
  assert.equal(loads, 0);
  workers[0].send({});
  await mesh;
  const [a, b, c] = ['a', 'b', 'c'].map((path) => run({ path, format: 'ReadStepFile' }));
  await tick();
  assert.equal(workers.length, 3);
  assert.equal(workers[0].stopped, true);
  assert.equal(loads, 1);
  assert.equal(workers[1].history[0].compiled, workers[2].history[0].compiled);
  workers[2].onerror({ message: 'Worker failed' });
  await assert.rejects(b, /Worker failed · b/);
  assert.equal(workers.length, 4);
  assert.equal(workers[3].history[0].compiled.id, 1);
  workers[1].send({ triangles: 12 });
  workers[3].send({ error: 'bad model' });
  assert.equal((await a).triangles, 12);
  await assert.rejects(c, /bad model · c/);
  const next = run({ path: 'd', format: 'ReadStepFile' });
  assert.equal(workers[1].history.at(-1).compiled, undefined);
  workers[1].send({});
  await next;
  assert.equal(workers[1].stopped, undefined);
  await wait(30);
  assert.ok(workers.every((w) => w.stopped));
  const after = run({ path: 'e', format: 'ReadStepFile' });
  await tick();
  workers.at(-1).send({});
  await after;
  assert.equal(loads, 2);
});

test('a failed WASM download can be retried without an orphaned job', async () => {
  let calls = 0;
  const run = geometryPool({
    create: () => ({
      postMessage() {
        this.onmessage({ data: 'ok' });
      },
      terminate() {},
    }),
    compile: async () => {
      if (++calls === 1) throw Error('offline');
      return {};
    },
  });
  const file = { path: 'part.step', format: 'ReadStepFile' };
  await assert.rejects(run(file), /offline/);
  assert.equal(await run(file), 'ok');
  assert.equal(calls, 2);
});

test('precompiled CAD bypasses workers and only generated files with a source are excluded from publication', async () => {
  const path = 'scene/models/a.step',
    cached = path + cadCacheSuffix;
  const source = 'cad source';
  const stamp = sourceStamp(strToU8(source));
  const text = 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n';
  const data = gzipSync(
    strToU8(
      '# ' +
        JSON.stringify({ stamp, vertices: 3, triangles: 1, min: [0, 0, 0], max: [1, 1, 0] }) +
        '\n' +
        text,
    ),
    { filename: cadCacheName },
  );
  const files = new Map([
    [path, source],
    [cached, data],
    ['a.obj', text],
    ['a.step.lite.obj.gz', data],
    ['runs/temp', 'x'],
  ]);
  const base = new Map([[path, 'before edit']]);
  const result = geometrySource({ files, base }, path);
  assert.equal(geometrySource({ files: new Map(files), base }, path), result);
  assert.equal((await result).text, text);
  assert.deepEqual([...publishFiles(files).keys()], [path, 'a.obj', 'a.step.lite.obj.gz']);
  assert.throws(() => checkPackage(pack(files)), /generated CAD cache/);
  assert.equal(await readMesh(data, sourceStamp(strToU8('new source'))), undefined);
  files.set(cached, gzipSync(strToU8(text)));
  assert.ok(publishFiles(files).has(cached));
});
