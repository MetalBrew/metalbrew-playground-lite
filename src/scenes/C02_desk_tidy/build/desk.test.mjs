import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import loadMujoco from '@mujoco/mujoco';
import { z } from 'zod/mini';
import { sceneCommand } from '../scripts/index.js';
import { loadModels } from '../../../simulation/engine.js';
import { resolveReferences } from '../../../simulation/references.js';
import { clutter, defaultSeed, scatter } from '../scripts/layout.js';
import { message, reset, status, transfer } from '../scripts/physics.js';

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
  assert.deepEqual(command('scatter'), { type: 'desk-layout', seed: 42, reference: false, cluttered: false });
  assert.deepEqual(command('clutter'), { type: 'desk-layout', seed: 42, reference: false, cluttered: true });
  assert.equal(command('scatter', 0).seed, 0);
  assert.equal(command('next-seed').seed, 43);
  assert.equal(command('next-seed', 999999).seed, 0);
  assert.deepEqual(command('reference'), { type: 'desk-layout', seed: 42, reference: true });
  for (const seed of [-1, 0.1, 1000000]) assert.throws(() => command('scatter', seed));
  assert.throws(() => command('reset'));
});

test('Both layouts replay without initial penetration', (t) => {
  const { runtime, advance } = scene(t);
  for (const layout of [clutter, scatter]) {
    runtime.cluttered = layout === clutter;
    for (let seed = 0; seed < 1000; seed++) {
      assert.deepEqual(layout(seed), layout(seed));
      runtime.deskSeed = seed;
      reset(runtime);
      mj.mj_forward(model, runtime.data);
      assert.equal(runtime.data.ncon, 0, layout.name + ' initial overlap at seed ' + seed);
    }
    assert.notDeepEqual(layout(0), layout(1));
    assert.equal(advance(650).sorted, 0);
  }
});

test('Both drinks settle against a journal and the mat on the default desk', (t) => {
  const { runtime, pose, advance } = scene(t);
  reset(runtime);
  assert.equal(runtime.deskSeed, defaultSeed);
  assert.equal(runtime.cluttered, true);
  assert.equal(advance(3000).sorted, 0);
  const mat = meta.desk.journal_1.target[2];
  for (const [name, { v }] of Object.entries(meta.desk)) {
    const [x, y, z] = pose(name);
    assert.ok(x > 0.09 && x < 0.53 && Math.abs(y) < 0.2 && z > mat - 0.001, name);
    assert.ok(Math.hypot(...runtime.data.qvel.subarray(v, v + 3)) < 0.005, name);
  }
  const contacts = runtime.data.contact;
  const pairs = [];
  for (let i = 0; i < runtime.data.ncon; i++) {
    const contact = contacts.get(i);
    pairs.push([model.geom_bodyid[contact.geom1], model.geom_bodyid[contact.geom2]]);
    contact.delete();
  }
  contacts.delete();
  for (const name of ['coffee', 'flask']) {
    const [, , , , x, y] = pose(name);
    const incline = Math.asin(Math.abs(1 - 2 * (x * x + y * y)));
    assert.ok(incline > Math.PI / 18 && incline < Math.PI / 4, name);
    const touches = (id) => pairs.some((pair) => pair.includes(meta.desk[name].id) && pair.includes(id));
    assert.ok(touches(meta.supports.office), name);
    assert.ok(
      [1, 2, 3].some((i) => touches(meta.desk['journal_' + i].id)),
      name,
    );
  }
});

test('Next seed, reference, transfer and reset preserve the selected layout mode', (t) => {
  globalThis.self = { mj };
  t.after(() => delete globalThis.self);
  const { runtime, pose, advance } = scene(t);
  const run = (action, seed) => message(runtime, sceneCommand.message({ action, seed }, runtime));
  reset(runtime);
  run('scatter', 1729);
  run('next-seed');
  assert.deepEqual(Array.from(pose('journal_1').slice(0, 2)), [0.438, 0.142]);
  run('reference');
  assert.equal(advance(900).sorted, 9);
  const target = scene(t).runtime;
  transfer(runtime, target);
  reset(target);
  assert.equal(target.cluttered, false);
  assert.equal(target.deskSeed, 1730);
  run('clutter', 1728);
  run('next-seed');
  const initial = runtime.data.qpos.slice();
  reset(runtime);
  assert.equal(runtime.cluttered, true);
  assert.deepEqual(runtime.data.qpos, initial);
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
