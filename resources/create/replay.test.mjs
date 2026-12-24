import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replay } from '../../src/create/replay.js';

test('replay schedules by relative timestamps and restores on cancellation', async (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => {
    now += ms;
    queueMicrotask(fn);
  });
  const controller = new AbortController();
  const calls = [];
  const ctx = {
    status: () => ({ ready: true, backend: 'sim' }),
    project: {
      files: new Map([['path', JSON.stringify([3, 3.125, 3.5, 4].map((time) => ({ time, qpos: [time] })))]]),
    },
    lab({ action }) {
      calls.push([action, now]);
      if (action === 'forward') now += 50;
      if (calls.length === 4) controller.abort();
    },
  };
  await assert.rejects(replay(ctx, 'path', controller.signal), { name: 'AbortError' });
  assert.deepEqual(calls, [
    ['save', 0],
    ['forward', 0],
    ['forward', 125],
    ['forward', 500],
    ['restore', 550],
  ]);
});
