import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRemote } from '../../src/sim2real/worker.js';

test('REAL endpoints keep independent actions, feedback and request IDs', async () => {
  const joints = ['elbow'];
  const connect = (id, angle) => {
    const sent = [];
    const robot = createRemote(
      (type, data) => sent.push({ type, ...structuredClone(data) }),
      { id, joints, registered_joints: joints },
      { joints, qadr: [0], dofs: [0] },
    );
    robot.receive({ t: 1, joints: [[angle, 0, 0]] });
    return { robot, sent };
  };
  const a = connect('a', 0.1),
    b = connect('b', 0.2);
  const starts = [a, b].map(({ robot }) => robot.start(null, [], true, null));
  for (const { robot, sent } of [b, a])
    robot.response({ request: sent[0].request, result: { config: {}, tools: {}, state: robot.status() } });
  await Promise.all(starts);
  a.robot.write([[20], [1], [0.3], [0], [0]]);
  b.robot.write([[20], [1], [0.4], [0], [0.2]], true);
  const closeA = a.robot.stop(false);
  assert.equal(b.robot.active, true);
  assert.equal(b.robot.joint('elbow')[0], 0.2);
  const closeB = b.robot.stop(true);
  b.robot.receive({ joints: [[0.1, null, null]] });
  assert.deepEqual(b.robot.joint('elbow'), [0.1, undefined, undefined]);
  for (const row of [null, [null, 0, 0]]) {
    b.robot.receive({ joints: [row] });
    assert.throws(() => b.robot.joint('elbow'), /elbow/);
    assert.ok(Number.isNaN(b.robot.read({ qpos: [0], qvel: [0] }).qpos[0]));
  }
  for (const { robot, sent } of [a, b]) {
    assert.equal(sent.at(-1).op, 'commit');
    robot.response({ request: sent.at(-1).request, result: true });
  }
  await Promise.all([closeA, closeB]);
  assert.equal(a.sent.at(-1).args.cancel, false);
  assert.equal(b.sent.at(-1).args.cancel, true);
  assert.deepEqual(a.sent[1].value.rows.elbow, [20, 1, 0.3, 0]);
  assert.deepEqual(b.sent[1].value.rows.elbow, [20, 1, 0.4, 0, 0.2]);
});

test('a hand can start with angles alone, while invalid angles and device errors remain distinct', async () => {
  const angles = Array(20).fill(0.12);
  async function start(row) {
    const robot = createRemote(
      (type, data) => {
        if (data.op === 'commit')
          queueMicrotask(() => robot.response({ request: data.request, result: true }));
      },
      { joints: [] },
      { joints: [] },
    );
    robot.receive({ t: 1, joints: [], hands: { left: row } });
    const started = robot.start('wuji_hand2', ['left'], false, null);
    robot.response({ request: 1, result: { config: {}, tools: {}, state: robot.status() } });
    await started;
    return robot.deviceState(0);
  }
  assert.deepEqual(await start([angles]), [angles, undefined, '']);
  assert.deepEqual(await start([angles, angles]), [angles, angles, '']);
  await assert.rejects(start([[1]]));
  await assert.rejects(start([angles, null, 'device error']), /device error/);
});

test('REAL hand feedback reports missing data without stopping an unrelated action', async () => {
  const joints = ['head_pitch_joint'];
  const robot = createRemote(() => {}, { joints, registered_joints: joints }, { joints });
  const start = robot.start(null, [], true, joints);
  robot.response({
    request: 1,
    result: { config: {}, tools: {}, state: { t: 1, joints: [[0]] } },
  });
  await start;
  assert.match(robot.deviceState(0, 'wuji_hand2')[2], /left/);
  robot.receive({ t: 2, hands: { left: [[], [], 'offline'] } });
  assert.deepEqual(robot.deviceState(0, 'wuji_hand2'), [undefined, undefined, 'offline']);
  robot.write([[20], [1], [0.2], [0], [0]]);
  const angles = Array(20).fill(0);
  robot.receive({ t: 3, hands: { left: [angles, []] } });
  assert.deepEqual(robot.deviceState(0, 'wuji_hand2'), [angles, undefined, '']);
  assert.equal(robot.active, true);
});

test('a configuration update needs an acknowledgement but no motion', async () => {
  const sent = [];
  const remote = createRemote((type, data) => sent.push(data), { joints: [] }, { joints: [] });
  const configure = remote.jointConfig({ joints: ['elbow'], kp: [0] });
  assert.equal(sent[0].op, 'configure');
  assert.equal(remote.active, false);
  remote.response({ request: sent[0].request, result: { config: { elbow: { kp: 0 } } } });
  assert.equal((await configure).config.elbow.kp, 0);
  const read = remote.jointConfig(null);
  assert.equal(sent[1].op, 'snapshot');
  remote.disconnect();
  await assert.rejects(read);
});

test('ending a motion leaves concurrent read-only operations intact', async () => {
  const sent = [];
  const remote = createRemote((type, data) => sent.push(data), { joints: [] }, { joints: [] });
  const state = remote.jointConfig(null);
  const image = remote.camera('head', 0, 1);
  remote.stop();
  remote.response({ request: sent[0].request, result: { joint: { kp: 20 } } });
  remote.response({ request: sent[1].request, result: { sequence: 12 } });
  assert.equal((await state).joint.kp, 20);
  assert.equal((await image).sequence, 12);
});
