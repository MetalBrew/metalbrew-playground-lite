import { test } from 'node:test';
import assert from 'node:assert/strict';
import { controlSessions } from '../../src/control/session.js';

test('one writer per robot, release waits for hold, idle supersedes pending hold', async () => {
  const events = [];
  let hold = Promise.withResolvers();
  const remote = {
    compensatedArm: 'right',
    stop() {},
    holdPosition(side) {
      assert.equal(side, 'right');
      return hold.promise;
    },
  };
  const slot = { id: 'A', remote };
  const slots = new Map([[slot.id, slot]]);
  const sessions = controlSessions({
    slots: () => slots,
    notify: (event) => events.push(event),
    report: assert.fail,
    snapshot() {},
  });
  const workspace = { id: 'workspace', run: true };
  const agent = { id: 'agent', run: true };
  sessions.acquire(slot, workspace);
  sessions.interrupt(slot);
  assert.equal(slot.client, workspace);
  const pending = sessions.release(slot, workspace);
  assert.throws(() => sessions.acquire(slot, agent));
  assert.throws(() => sessions.acquire(slot, workspace));
  assert.equal(events.length, 1);
  hold.resolve();
  await pending;
  assert.equal(slot.client, null);
  sessions.acquire(slot, agent);
  hold = Promise.withResolvers();
  const cancelled = sessions.release(slot, agent);
  sessions.idle(slot);
  sessions.acquire(slot, workspace);
  hold.resolve();
  await cancelled;
  assert.equal(slot.client, workspace);
  assert.deepEqual(
    events.map(({ active }) => active),
    [true, false, true, false, true],
  );
});

test('release joins a pending SDK hold and keeps the owner on failed acknowledgement', async () => {
  let requests = 0;
  const result = Promise.withResolvers();
  const remote = {
    compensatedArm: 'left',
    stop: assert.fail,
    holdPosition() {
      requests++;
      return result.promise;
    },
  };
  const slot = { id: 'A', remote };
  const errors = [];
  const sessions = controlSessions({
    slots: () => new Map([[slot.id, slot]]),
    notify() {},
    report: (id, error) => errors.push([id, error]),
    snapshot() {},
  });
  const client = { id: 'workspace', run: true };
  sessions.acquire(slot, client);
  const pending = sessions.hold(slot, 'left');
  client.interrupted = true;
  sessions.interrupt(slot);
  const released = sessions.release(slot, client);
  result.reject(Error('hold failed'));
  await assert.rejects(pending);
  await released;
  assert.equal(requests, 1);
  assert.equal(slot.client, client);
  assert.deepEqual(errors, [['A', 'hold failed']]);
});

test('teleoperation and code exclude each other on the same robot', () => {
  const robot = {
    acquire(task) {
      this.task = task;
      return true;
    },
    release(task) {
      if (this.task === task) this.task = null;
    },
  };
  const slot = { id: 'A', robot };
  const sessions = controlSessions({
    slots: () => new Map([[slot.id, slot]]),
    notify() {},
    report: assert.fail,
    snapshot() {},
  });
  const client = { id: 'workspace', app: 'workspace', run: true };
  sessions.acquire(slot, client);
  assert.equal(sessions.teleop(slot, true), false);
  sessions.release(slot, client);
  assert.equal(sessions.teleop(slot, true), true);
  assert.throws(() => sessions.acquire(slot, client));
  sessions.teleop(slot, false);
  sessions.acquire(slot, client);
});
