import assert from 'node:assert/strict';
import test from 'node:test';
import loadMujoco from '@mujoco/mujoco';
import { checkPath } from '../../src/notebook/self-collision.js';

const mj = await loadMujoco();

test('RUA checks intermediate poses, tolerates shallow contacts and permits withdrawal', (t) => {
  const files = new mj.MjVFS();
  files.addBuffer(
    'contact.xml',
    new TextEncoder().encode(`<mujoco>
    <worldbody>
      <body name="arm"><joint type="slide" axis="1 0 0"/><geom size=".05"/></body>
      <body name="torso" pos=".2 0 0"><geom size=".05"/></body>
      <body name="other"><joint type="slide" axis="0 1 0"/><geom size=".05"/></body>
      <geom name="prop" size=".08"/>
    </worldbody>
  </mujoco>`),
  );
  const model = mj.MjModel.mj_loadXML('contact.xml', files);
  files.delete();
  const data = new mj.MjData(model),
    query = new mj.MjData(model);
  t.after(() => {
    query.delete();
    data.delete();
    model.delete();
  });
  const slot = { context: { model, data, query }, bodies: new Set([1, 2, 3]), meta: { hand_a: [[], []] } };
  const check = (...positions) =>
    checkPath(
      mj,
      slot,
      [0, 1],
      positions.map((x) => [x, NaN]),
      true,
    );
  // The unmapped prop and unmeasured other arm both overlap the start.
  assert.equal(check(0, 0.0999), '');
  assert.equal(check(0, 0.1009), '');
  assert.match(check(0, 0.1011), /Self-collision.*1.1 mm/);
  assert.match(check(0, 0.08, 0.4), /segment 2\/2/);
  assert.equal(check(0.104, 0.102, 0), '');
  assert.match(check(0.104, 0.102, 0.103), /Self-collision/);
  assert.match(check(0.104, 0.08, 0.102), /Self-collision/);
  assert.match(check(0, 1e100), /joint units/);
  assert.equal(data.qpos[0], 0);
});
