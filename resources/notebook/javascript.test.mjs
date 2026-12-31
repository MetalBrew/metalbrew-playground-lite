import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import loadMujoco from '@mujoco/mujoco';
import { runJavaScript } from '../../src/notebook/javascript.js';
import { gripSample } from '../../src/notebook/rua-sensors.js';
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
    const reply = await runJavaScript(code, mj, runtime);
    assert.equal(reply.success, true, reply.reason);
  }
});

test('JavaScript uses live SIM objects and snapshots JSON results', async () => {
  const runtime = scene();
  const reply = await runJavaScript(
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

test('JavaScript reports errors and partial output without replaying writes', async () => {
  const runtime = scene();
  const run = (code) => runJavaScript(code, {}, runtime);
  const failed = await run("data.qpos[0]++; console.warn('partial'); throw Error('failed')");
  assert.deepEqual(failed, { success: false, output: 'partial\n', reason: 'failed' });
  assert.equal(runtime.data.qpos[0], 2);
  for (const code of ['return (', 'return () => 1', 'return "x".repeat(1000001)'])
    assert.equal((await run(code)).success, false);
  assert.equal((await run('console.log("x".repeat(15000))')).output.length, 12000);
  assert.equal((await run('return Promise.resolve(8)')).result, 8);
});

test('Worker JS awaits the selected transport and stops pending jobs without Python', async () => {
  const controller = new AbortController();
  const bridge = { resolve: () => ({ read: async (n) => new Float64Array([n]) }) };
  const run = (code) => runJavaScript(code, null, null, bridge, { n: 7 }, controller.signal);
  assert.deepEqual((await run('return await deviceBridge.resolve().read(args.n)')).result, [7]);
  const job = run('console.log("started"); await new Promise(() => {})');
  controller.abort(Error('Stopped'));
  assert.deepEqual(await job, { success: false, output: 'started\n', reason: 'Stopped' });
  assert.equal((await run('return 1')).success, false);
});

test('Probe capture starts on the first photo, records missing feedback and rejects stale images', async () => {
  const source = await readFile(
    new URL('../../src/scenes/E03_probe_capture/tasks/capture.js', import.meta.url),
    'utf8',
  );
  const joints = ['waist', 'right_arm', 'left_arm', 'head'];
  const d = {
    environment: 'real',
    id: 'arm',
    serial: 1,
    deviceInfo: () => ({ joints }),
    cameraInfo: { right: {}, left: {}, head: {} },
    deviceSnapshot: () => ({ t: 1, joints: joints.map(() => [0, 1, 2]) }),
    cameraFrame: async (name, after) => ({
      sequence: after == null ? 10 : 11,
      jpeg: new Uint8Array([255, 216, 255, 217]),
    }),
  };
  const run = (note, batch) =>
    runJavaScript(
      source,
      null,
      null,
      { resolve: () => d },
      { side: 'right', batch, index: batch ? 2 : 1, note },
    );
  const result = await run('  3 号窝，向左倾  ');
  assert.equal(result.success, true, result.reason);
  assert.equal(result.changes.size, 5);
  const { batch } = result.result;
  assert.ok(result.changes.has(batch.root + '/session.json'));
  const record = JSON.parse(result.changes.get(result.result.path));
  assert.deepEqual(record.joint_names, joints);
  assert.equal(record.images.right.sequence, 11);
  assert.equal(record.note, '3 号窝，向左倾');
  assert.equal(result.result.note, record.note);
  const blank = await run(undefined, batch);
  assert.equal(blank.result.path, batch.root + '/0002.json');
  assert.equal(blank.changes.size, 4);
  assert.equal(JSON.parse(blank.changes.get(blank.result.path)).note, '');
  assert.deepEqual(record.before.joints, record.after.joints);
  d.cameraInfo = { left: {}, head: {} };
  d.deviceSnapshot = () => ({ joints: [[0, 1, 2]] });
  const partial = await run();
  const row = JSON.parse(partial.changes.get(partial.result.path));
  assert.deepEqual(row.missing_joints, joints.slice(1));
  assert.equal(row.side, 'right');
  assert.equal(partial.result.photo, row.images.left.file);
  d.cameraFrame = async () => ({ sequence: 11 });
  const stale = await run();
  assert.equal(stale.success, false);
  assert.equal(stale.changes, undefined);
});

test('Probe gripper applies preload to the selected tool regardless of reported width', async () => {
  const source = await readFile(
    new URL('../../src/scenes/E03_probe_capture/tasks/control.js', import.meta.url),
    'utf8',
  );
  let drive = 1,
    width = 0.026,
    ended;
  const d = {
    environment: 'real',
    deviceInfo: () => ({ grippers: ['left', 'right'] }),
    start(dt, position, tool, hands, body) {
      assert.equal(tool, 'gripper');
      assert.equal(body, false);
      return { id: 4 };
    },
    jawTargets: () => [drive, 0],
    jawSample: () => ({ width_m: width }),
    hand(index, [angle]) {
      assert.equal(index, 0);
      assert.ok(Math.abs(angle - drive) < 0.009);
      drive = angle;
    },
    sendTools() {},
    cycle() {},
    stop(id, completed) {
      assert.equal(id, 4);
      ended = completed;
    },
  };
  const run = (action) => runJavaScript(source, null, null, { resolve: () => d }, { side: 'left', action });
  assert.deepEqual((await run('release')).result, { mm: '26.0' });
  assert.ok(Math.abs(gripSample({ drive }).width_m - 0.018) < 1e-6);
  width = 0.021;
  assert.deepEqual((await run('clamp')).result, { mm: '21.0' });
  assert.deepEqual((await run('clamp')).result, { mm: '21.0' });
  assert.equal(ended, true);
  assert.ok(Math.abs(gripSample({ drive }).width_m - 0.015) < 1e-6);
});
