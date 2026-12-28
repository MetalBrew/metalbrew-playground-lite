import assert from 'node:assert/strict';
import test from 'node:test';
import { reset as placeTags } from '../../src/scenes/C01_tag_pick/scripts/physics.js';
import { moveObject, sceneObjects } from '../../src/notebook/lab.js';

const model = {
  nbody: 6,
  body_parentid: [0, 0, 1, 0, 0, 0],
  body_mocapid: [-1, -1, -1, -1, -1, 0],
  body_jntadr: [-1, 0, -1, -1, -1, -1],
  body_jntnum: [0, 1, 0, 0, 0, 0],
  body_mass: [0, 2, 1, 4, 3, 0],
  body_gravcomp: [0, 1, 0, 0, 0, 0],
  jnt_type: [0],
  jnt_qposadr: [1],
  jnt_dofadr: [1],
};

test('SIM selection groups free subparts and excludes robots and mocap handles', () => {
  const objects = sceneObjects({ mj_id2name: (_, type, id) => 'part' + id }, model, [
    { bodies: { head: 4 } },
  ]);
  assert.equal(objects[1], objects[2]);
  assert.equal(objects[1].gravcomp, 1);
  assert.equal(objects[3].fixed, true);
  assert.equal(objects[4], undefined);
  assert.equal(objects[5], undefined);
});

test('SIM placement changes only the selected free joint and its velocity', () => {
  const data = { qpos: new Float64Array(9).fill(8), qvel: new Float64Array(8).fill(7) };
  const pose = [1, 2, 3, 1, 0, 0, 0];
  moveObject(model, data, 1, pose);
  assert.throws(() => moveObject(model, data, 3, pose));
  assert.throws(() => moveObject(model, data, 1, Array(7).fill(0)));
  assert.deepEqual([...data.qpos], [8, ...pose, 8]);
  assert.deepEqual([...data.qvel], [7, 0, 0, 0, 0, 0, 0, 7]);
});

test('C01 keeps the coaster in front of the lifted cylinder for every jitter extreme', (t) => {
  const initial = [0.38, -0.233, 0.77, 1, 0, 0, 0, 0.315, -0.169, 0.743, 1, 0, 0, 0];
  const meta = { object_q: initial.map((_, i) => i) };
  let bits;
  t.mock.method(Math, 'random', () => (bits >>= 1) & 1);
  for (let mask = 0; mask < 16; mask++) {
    bits = mask << 1;
    const qpos = initial.slice();
    placeTags({ meta, data: { qpos } });
    assert.ok(qpos[0] - qpos[7] >= 0.044 && qpos[8] - qpos[1] >= 0.043);
    assert.ok(Math.hypot(qpos[0] - qpos[7], qpos[1] - qpos[8]) > 0.024 + 0.029);
    for (const i of [2, 3, 4, 5, 6, 9, 10, 11, 12, 13]) assert.equal(qpos[i], initial[i]);
  }
});
