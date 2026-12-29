import test from 'node:test';
import assert from 'node:assert/strict';
import { motionRecording } from '../../src/create/rua/recording.js';

function harness(t) {
  let stamp = 0,
    revision,
    spec;
  t.mock.method(performance, 'now', () => stamp);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const lifetime = new AbortController();
  const rec = motionRecording((next, id) => {
    spec = next;
    revision = id;
  }, lifetime.signal);
  const record = () => rec.request({ op: 'record', cam: 'right', side: 'left' });
  const query = (op) => JSON.parse(rec.request({ op }).json);
  const review = (args = {}) =>
    JSON.parse(
      rec.request({
        op: 'review',
        origin: 'latest',
        action: -1,
        start: -1,
        end: 0,
        interval: 0.1,
        count: 12,
        ...args,
      }).json,
    );
  function sample(ms, id = revision) {
    stamp = ms;
    const at = performance.timeOrigin + ms;
    rec.sample(id, { at, jpeg: new Uint8Array(3) });
    rec.sample(id, { at, width_m: 0.04 });
  }
  return { rec, record, query, review, sample, lifetime, subscription: () => ({ spec, revision }) };
}

test('Recorded action and observation offsets share a clock, preserve real stamps and skip previews', async (t) => {
  const { rec, record, query, review, sample } = harness(t);
  const ready = record();
  assert.throws(record, /Stop/);
  assert.equal(rec.mark({ op: 'goto', dry_run: true }), undefined);
  sample(50);
  assert.equal(JSON.parse((await ready).json).frames, 1);
  rec.observe();
  const marker = rec.mark({ op: 'keyframes' }, 'A1.1');
  for (const ms of [151, 248, 352, 451]) sample(ms);
  marker.end = performance.timeOrigin + 451;
  rec.observe();
  sample(504);
  const info = query('stop_recording');
  assert.equal(info.actions.length, 1);
  assert.equal(info.active, false);
  sample(654);
  const clip = review({ origin: 'start', start: 0, end: 0.41 });
  assert.equal(clip.action, 'A1.1');
  assert.deepEqual(
    clip.frames.map((r) => r.t),
    [0, 0.101, 0.198, 0.302, 0.401],
  );
  assert.deepEqual(
    clip.curve.map((r) => r.t),
    clip.frames.map((r) => r.t),
  );
  assert.deepEqual(review({ origin: 'previous', start: 0, end: 0.41 }).frames, clip.frames);
  assert.equal(review({ origin: 'end' }).curve.at(-1).t, 0);
  assert.equal(review({ origin: 'observe' }).curve.at(-1).t, 0);
  for (const args of [
    { interval: 0.03 },
    { count: 13 },
    { count: 0 },
    { cam: 'head' },
    { side: 'right' },
    { origin: 'end', action: 3 },
  ])
    assert.throws(() => review(args));
});

test('Recording expires after one minute, caps samples, replaces clips and releases on abort', (t) => {
  const { rec, record, query, review, sample, subscription, lifetime } = harness(t);
  record();
  const { revision } = subscription();
  for (let i = 0; i < 360; i++) sample(i * 30);
  assert.equal(query('recording').samples, 300);
  assert.equal(query('recording').frames, 300);
  sample(59000);
  sample(60000);
  t.mock.timers.tick(60000);
  assert.equal(subscription().spec, null);
  assert.equal(query('recording').active, false);
  assert.equal(review({ start: -12 }).truncated, true);
  assert.equal(review().frames.length, 2);
  record();
  sample(60050, revision);
  assert.throws(() => review(), /No retained/);
  sample(60100);
  assert.equal(query('recording').frames, 1);
  lifetime.abort();
  assert.equal(subscription().spec, null);
  assert.throws(() => review(), /Start/);
  rec.sample(revision, { error: 'late' });
});
