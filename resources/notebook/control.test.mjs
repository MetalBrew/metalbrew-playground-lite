import { test } from 'node:test';
import assert from 'node:assert/strict';
import { controlSessions } from '../../src/control/session.js';

function fixture(device) {
  const events = [];
  const slot = { id: 'robot', ...device };
  const slots = new Map([[slot.id, slot]]);
  const sessions = controlSessions({ slots: () => slots, notify: (event) => events.push(event) });
  const client = (id) => ({ id, run: true });
  return { events, slot, sessions, workspace: client('workspace'), agent: client('agent') };
}

test('one writer per robot until final acknowledgement, even with concurrent stop', async () => {
  const result = Promise.withResolvers(),
    calls = [];
  const { events, slot, sessions, workspace, agent } = fixture({
    remote: {
      stop(cancel) {
        calls.push(cancel);
        return result.promise;
      },
    },
  });
  sessions.acquire(slot, workspace);
  sessions.acquire(slot, workspace);
  const action = sessions.endAction(slot, false);
  const finish = sessions.release(slot, workspace, true);
  assert.throws(() => sessions.acquire(slot, agent));
  assert.deepEqual(calls, [false]);
  result.resolve();
  await Promise.all([action, finish]);
  sessions.acquire(slot, agent);
  assert.deepEqual(
    events.map((e) => [e.session, e.active]),
    [
      ['workspace', true],
      ['workspace', false],
      ['agent', true],
    ],
  );
});

test('idle supersedes a late cancellation and cannot clear a subsequent execution', async () => {
  const result = Promise.withResolvers();
  const { slot, sessions, workspace, agent } = fixture({
    remote: {
      stop(cancel) {
        assert.ok(cancel);
        return result.promise;
      },
      disconnect() {},
    },
  });
  sessions.acquire(slot, workspace);
  const finish = sessions.release(slot, workspace, true);
  sessions.idle(slot);
  sessions.acquire(slot, agent);
  result.reject(Error('offline'));
  await assert.rejects(finish, /offline/);
  assert.equal(slot.client, agent);
});

test('teleoperation and code exclude each other, release preserves RUN', async () => {
  let running = false;
  const { slot, sessions, workspace } = fixture({
    robot: { start: () => (running = true), exit: () => (running = false) },
  });
  assert.ok(sessions.teleop(slot, true));
  assert.throws(() => sessions.acquire(slot, workspace));
  sessions.teleop(slot, false);
  sessions.acquire(slot, workspace);
  assert.equal(sessions.teleop(slot, true), false);
  await sessions.release(slot, workspace, false);
  assert.equal(running, true);
  assert.equal(slot.client, null);
  sessions.idle(slot);
  assert.equal(running, false);
  workspace.stopped = true;
  assert.throws(() => sessions.acquire(slot, workspace));
});

test('SIM stops the lift on action end and on exit, leaving a gain transition to finish', async () => {
  const data = { ctrl: [1], qpos: [0.3] };
  const { sessions, slot, workspace } = fixture({
    robot: { start: () => true, exit() {} },
    meta: { lift: { actuator: 0, qadr: 0 } },
    context: { data },
  });
  sessions.acquire(slot, workspace);
  slot.liftTarget = 1;
  sessions.endAction(slot, false);
  assert.equal(data.ctrl[0], 0.3);
  assert.equal(slot.liftTarget, null);
  slot.robot.transitioning = true;
  await sessions.release(slot, workspace, true);
  assert.throws(() => sessions.acquire(slot, workspace));
  assert.equal(sessions.teleop(slot, true), false);
  slot.robot.transitioning = false;
  sessions.acquire(slot, workspace);
  slot.liftTarget = 0.6;
  data.qpos[0] = 0.4;
  sessions.idle(slot);
  assert.equal(data.ctrl[0], 0.4);
  assert.equal(slot.liftTarget, null);
});
