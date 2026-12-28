import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import loadMujoco from '@mujoco/mujoco';
import { z } from 'zod/mini';
import { sceneCommand } from '../scripts/index.js';
import { loadModels } from '../../../simulation/engine.js';
import { resolveReferences } from '../../../simulation/references.js';
import { scatter } from '../scripts/layout.js';
import { reset, status } from '../scripts/physics.js';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const mj = await loadMujoco();
const [model] = loadModels(mj, { xml: read('models/world.xml'), assets: [] });
const meta = resolveReferences(mj, model, JSON.parse(read('runtime/physics.json')).bindings);

function scene(t) {
  const data = new mj.MjData(model);
  t.after(() => data.delete());
  const runtime = { model, data, meta, settled: new Map() };
  function pose(name) {
    const { q } = meta.desk[name];
    return data.qpos.subarray(q, q + 7);
  }
  function advance(ms) {
    for (let i = 0; i < ms; i++) {
      mj.mj_step(model, data);
      if (i % 20 === 0) status(runtime);
    }
    return status(runtime);
  }
  return { runtime, pose, advance };
}

test('Desk commands share the panel seed range, replay, wrap and reference semantics', () => {
  const schema = z.strictObject(sceneCommand.schema(z));
  const command = (action, seed) => sceneCommand.message(schema.parse({ action, seed }), { deskSeed: 42 });
  assert.deepEqual(command('scatter'), { type: 'desk-layout', seed: 42, reference: false });
  assert.equal(command('scatter', 0).seed, 0);
  assert.equal(command('next-seed').seed, 43);
  assert.equal(command('next-seed', 999999).seed, 0);
  assert.deepEqual(command('reference'), { type: 'desk-layout', seed: 42, reference: true });
  for (const seed of [-1, 0.1, 1000000]) assert.throws(() => command('scatter', seed));
  assert.throws(() => command('reset'));
});

test('Seeded layouts replay without penetration or unintended credit', (t) => {
  const { runtime, advance } = scene(t);
  for (let seed = 0; seed < 1000; seed++) {
    assert.deepEqual(scatter(seed), scatter(seed));
    runtime.deskSeed = seed;
    reset(runtime);
    mj.mj_forward(model, runtime.data);
    assert.equal(runtime.data.ncon, 0, 'initial overlap at seed ' + seed);
  }
  assert.notDeepEqual(scatter(0), scatter(1));
  assert.equal(advance(650).sorted, 0);
});

test('All nine reference poses settle and keep supporting the stack', (t) => {
  const { advance } = scene(t);
  assert.equal(advance(300).sorted, 0);
  assert.equal(advance(200).sorted, 9);
  assert.equal(advance(2500).sorted, 9);
});

test('Swapped coasters, tray positions and books still count within tolerance', (t) => {
  const { pose, advance } = scene(t);
  for (const [a, b] of [
    ['coffee', 'flask'],
    ['stamp', 'earbuds'],
    ['journal_1', 'journal_3'],
  ]) {
    const tmp = pose(a).slice();
    pose(a).set(pose(b));
    pose(b).set(tmp);
  }
  pose('coffee')[1] += 0.02;
  pose('flask')[1] -= 0.02;
  for (const name of ['journal_1', 'journal_2', 'journal_3']) pose(name)[1] += 0.019;
  pose('journal_1')[1] += 0.014;
  const angle = (14 * Math.PI) / 180;
  pose('journal_1').set([Math.cos(angle / 2), 0, 0, Math.sin(angle / 2)], 3);
  pose('stapler')[1] -= 0.022;
  const result = advance(900);
  assert.equal(result.sorted, 9, JSON.stringify(result));
});

test('Reject a hovering tool, off-center cup, and skewed top journal', (t) => {
  const { pose, advance, runtime } = scene(t);
  pose('coffee')[1] -= 0.028;
  pose('journal_3').set([Math.cos(0.21), 0, 0, Math.sin(0.21)], 3);
  const result = advance(850);
  assert.equal(result.drinks, 1);
  assert.equal(result.books, 2);
  pose('stamp')[2] += 0.002;
  mj.mj_forward(model, runtime.data);
  assert.equal(status(runtime).tray, 3);
  assert.equal(advance(200).tray, 3);
  assert.equal(advance(300).tray, 4);
});

test('A loose journal on the mat does not cancel a valid pair', (t) => {
  const { pose, advance } = scene(t);
  pose('journal_1').set([0.32, 0, pose('journal_1')[2]]);
  pose('journal_2')[2] -= 0.032;
  pose('journal_3')[2] -= 0.032;
  assert.equal(advance(700).books, 2);
  pose('journal_2')[1] += 0.042;
  pose('journal_3')[1] += 0.042;
  assert.equal(advance(500).books, 0);
});
