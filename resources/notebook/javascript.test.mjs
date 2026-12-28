import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import loadMujoco from '@mujoco/mujoco';
import { runJavaScript } from '../../src/notebook/javascript.js';
import { loadModels } from '../../src/simulation/engine.js';

function scene() {
  return {
    model: { nq: 2 },
    data: { qpos: new Float64Array([1, 2]) },
    extension: {
      message(runtime, value) {
        runtime.data.qpos[0] = value;
      },
    },
  };
}

test('JavaScript reference examples match the installed MuJoCo bindings', async (t) => {
  const doc = await readFile(new URL('../../src/create/docs/javascript.md', import.meta.url), 'utf8');
  const mj = await loadMujoco();
  assert.ok(doc.includes('@mujoco/mujoco@' + mj.mj_versionString()));
  const [model] = loadModels(mj, {
    xml: `<mujoco><worldbody><geom type="plane" size="1 1 .1"/>
      <body name="item"><freejoint/><geom size=".05"/></body></worldbody></mujoco>`,
    assets: [],
  });
  const data = new mj.MjData(model);
  t.after(() => {
    data.delete();
    model.delete();
  });
  mj.mj_forward(model, data);
  const runtime = { model, data, meta: {}, extension: {} };
  const examples = [...doc.matchAll(/^```js\n([\s\S]*?)^```/gm)];
  assert.ok(examples.length);
  for (const [, code] of examples) {
    const reply = runJavaScript(code, mj, runtime);
    assert.equal(reply.success, true, reply.reason);
  }
});

test('JavaScript uses live SIM objects and snapshots JSON results', () => {
  const runtime = scene();
  const reply = runJavaScript(
    `extension.message(runtime, mj.value);
     console.log(model.nq, data === runtime.data);
     return { pose: data.qpos };`,
    { value: 42 },
    runtime,
  );
  assert.equal(runtime.data.qpos[0], 42);
  runtime.data.qpos[0] = 0;
  assert.deepEqual(reply, { success: true, output: '2 true\n', result: { pose: [42, 2] } });
});

test('JavaScript reports errors and partial output without replaying writes', () => {
  const runtime = scene();
  const run = (code) => runJavaScript(code, {}, runtime);
  const failed = run("data.qpos[0]++; console.warn('partial'); throw Error('failed')");
  assert.deepEqual(failed, { success: false, output: 'partial\n', reason: 'failed' });
  assert.equal(runtime.data.qpos[0], 2);
  for (const code of [
    'return (',
    'return Promise.resolve(1)',
    'return () => 1',
    'return "x".repeat(1000001)',
  ])
    assert.equal(run(code).success, false);
  assert.equal(run('console.log("x".repeat(15000))').output.length, 12000);
  assert.equal(run('return 8').result, 8);
});
