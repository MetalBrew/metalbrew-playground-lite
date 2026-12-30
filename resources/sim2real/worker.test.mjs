import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRemote } from '../../src/sim2real/worker.js';

test('REAL endpoints keep independent command leases, feedback and request IDs', async () => {
  const joints = ['elbow'];
  const connect = (id, angle) => {
    const sent = [];
    const robot = createRemote(
      (type, data) => sent.push({ type, ...structuredClone(data) }),
      { id, joints },
      { joints, qadr: [0], dofs: [0] },
    );
    robot.receive({ t: 1, joints: [[angle, 0, 0]] });
    return { robot, sent };
  };
  const a = connect('a', 0.1),
    b = connect('b', 0.2);
  const starts = [a, b].map(({ robot }) => robot.start(null, [], true, null));
  for (const { robot, sent } of [b, a])
    robot.response({ request: sent[0].request, result: { lease: robot.info.id, joints, hands: [] } });
  await Promise.all(starts);
  a.robot.write([[20], [1], [0.3], [0], [0]]);
  b.robot.write([[20], [1], [0.4], [0], [0]]);
  a.robot.stop();
  assert.equal(b.robot.active, true);
  assert.equal(b.robot.joint('elbow')[0], 0.2);
  b.robot.stop();
  b.robot.receive({ joints: [[0.1, null, null]] });
  assert.deepEqual(b.robot.joint('elbow'), [0.1, undefined, undefined]);
  for (const row of [null, [null, 0, 0]]) {
    b.robot.receive({ joints: [row] });
    assert.throws(() => b.robot.joint('elbow'), /elbow/);
    assert.ok(Number.isNaN(b.robot.read({ qpos: [0], qvel: [0] }).qpos[0]));
  }
  for (const { robot, sent } of [a, b]) {
    assert.equal(sent.at(-1).lease, robot.info.id);
    assert.ok(sent.filter((row) => row.value).every((row) => row.value.lease === robot.info.id));
  }
});

test('a hand can start with angles alone, while invalid angles and device errors remain distinct', async () => {
  const angles = Array(20).fill(0.12);
  async function start(row) {
    const robot = createRemote(() => {}, { joints: [] }, { joints: [] });
    robot.receive({ t: 1, joints: [], hands: { left: row } });
    const started = robot.start('wuji_hand2', ['left'], false, null);
    robot.response({ request: 1, result: { joints: [], hands: ['left'], lease: 'hand' } });
    await started;
    return robot.deviceState(0);
  }
  assert.deepEqual(await start([angles]), [angles, undefined]);
  assert.deepEqual(await start([angles, angles]), [angles, angles]);
  await assert.rejects(start([[1]]));
  await assert.rejects(start([angles, null, 'device error']), /device error/);
});

test('REAL hand feedback reports missing data without stopping an unrelated lease', async () => {
  const joints = ['head_pitch_joint'];
  const robot = createRemote(() => {}, { joints }, { joints });
  const start = robot.start(null, [], true, joints);
  robot.response({
    request: 1,
    result: { lease: 'head', joints, hands: [], state: { t: 1, joints: [[0]] } },
  });
  await start;
  assert.match(robot.handFeedback(0)[2], /left/);
  robot.receive({ t: 2, hands: { left: [[], [], 'offline'] } });
  assert.deepEqual(robot.handFeedback(0), [undefined, undefined, 'offline']);
  robot.write([[20], [1], [0.2], [0], [0]]);
  const angles = Array(20).fill(0);
  robot.receive({ t: 3, hands: { left: [angles, []] } });
  assert.deepEqual(robot.handFeedback(0), [angles, undefined, '']);
  assert.equal(robot.active, true);
});

test('ending a writer retains the acknowledged arm until gateway standby', async () => {
  const sent = [],
    joints = ['elbow'];
  const remote = createRemote((type, data) => sent.push(data), { joints }, { joints });
  await assert.rejects(remote.gravityCompensation('left', joints));
  assert.equal(sent.length, 0);
  remote.info.gravity_compensation = true;
  const pending = remote.gravityCompensation('left', joints);
  remote.response({ request: sent[0].request, result: { compensatedArm: 'left' } });
  await pending;
  remote.stop();
  assert.equal(remote.active, false);
  assert.equal(remote.compensatedArm, 'left');
  remote.controlEvent({ event: 'standby' });
  assert.equal(remote.compensatedArm, null);
});

test('the same REAL workspace can resume motion only after a confirmed hold', async () => {
  const sent = [],
    joints = ['elbow'];
  const remote = createRemote(
    (type, data) => sent.push(data),
    { joints, compensatedArm: 'right' },
    { joints },
  );
  await assert.rejects(remote.holdPosition('left'));
  const pending = remote.holdPosition('right');
  assert.equal(sent[0].op, 'hold');
  await assert.rejects(remote.start(null, [], true, joints));
  remote.response({ request: sent[0].request, result: true });
  await pending;
  assert.equal(remote.compensatedArm, null);
  const next = remote.start(null, [], true, joints);
  remote.response({ request: sent[1].request, result: { lease: 'next', joints, hands: [] } });
  await next;
  assert.ok(remote.active);
});
