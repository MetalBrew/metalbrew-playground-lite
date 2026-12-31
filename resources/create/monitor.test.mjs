import test from 'node:test';
import assert from 'node:assert/strict';
import { gripCurve, handCurve, monitor } from '../../src/create/rua/monitor.js';
import { evidenceStore } from '../../src/create/rua/evidence.js';
import { roiTracker } from '../../src/vision/roi-tracker.js';

test('jaw history ignores repeats, separates gaps and expires samples', () => {
  const curve = gripCurve({ window_s: 0.5, closed_m: 0.001, drop_m: 0.002 });
  const sample = (time, width_m) => curve.sample({ time, width_m, effort: 1 });
  assert(!sample(0, 0.04).alert);
  assert.equal(sample(0, 0), undefined);
  assert.equal(sample(0.1, null).alert, 'feedback_missing');
  assert(!sample(0.2, 0.03).alert);
  assert(!sample(0.3, 0.029).alert);
  assert.equal(sample(0.4, 0.027).alert, 'closing_trend');
  assert(!sample(0.5, 0.026).alert);
  assert.equal(sample(0.6, 0).alert, 'closed');
  assert(!sample(0.7, 0).alert);
  sample(1.5, 0.04);
  assert.equal(curve.history.length, 1);
});
test('slip wakes Python and notifies the next model step without interrupting motion', async () => {
  let callback,
    stops = 0;
  const pending = Promise.withResolvers();
  const lifetime = new AbortController();
  const live = {
    ruaBackground() {},
    rua: () => pending.promise,
    execution: { owner: 'rua' },
    ruaSensor(key, spec, revision, receive) {
      callback = spec ? (value) => receive({ key, revision, value }) : null;
    },
    interruptRua() {
      stops++;
      pending.reject(Error('interrupted'));
    },
  };
  const m = monitor(live, {}, null, lifetime.signal);
  await m.request({
    op: 'watch',
    kind: 'grip',
    side: 'left',
    enabled: true,
    window_s: 1,
    closed_m: 0.002,
    drop_m: 0.002,
  });
  m.launch('{}');
  const wait = m.request({ op: 'monitor', timeout: 2, history: true });
  [0.05, 0.049, 0.046].forEach((width_m, time) => callback({ time: time / 10, width_m }));
  const result = await wait;
  assert.equal(result.motion, 'running');
  assert.equal(result.events[0].alert, 'closing_trend');
  assert.equal(result.sensors['grip.left'].history.length, 3);
  const idle = m.settle();
  callback({ time: 0.4, width_m: 0 });
  await idle;
  const event = m.receive();
  assert.equal(event.data.events[0].alert, 'closed');
  event.acknowledge();
  assert(!m.receive());
  assert.equal(stops, 0);
  await m.request({ op: 'interrupt' });
  await assert.rejects(m.request({ op: 'wait' }), /interrupted/);
  await m.request({ op: 'finish', motion: 'interrupted' });
  assert.equal((await m.outcome).motion, 'interrupted');
  await m.request({ op: 'collect' });
  assert.equal(stops, 1);
  lifetime.abort();
  assert.equal(callback, null);
});
test('tracks image motion in full-resolution coordinates, ignores repeats and flags occlusion', async () => {
  const track = roiTracker([8, 8, 12, 12], 0.8);
  const frame = (time, x) => {
    const rgb = new Uint8Array(64 * 64 * 3);
    for (let j = 0; j < 12 && x !== null; j++)
      for (let i = 0; i < 12; i++) {
        const p = ((j + 8) * 64 + x + i) * 3;
        rgb.fill((i * 17 + j * 41) % 255, p, p + 3);
      }
    return { rgb, width: 64, height: 64, time };
  };
  assert.deepEqual((await track(frame(1, 8))).box, [8, 8, 12, 12]);
  assert.equal(await track(frame(1, 14)), undefined);
  assert.deepEqual((await track(frame(2, 14))).box, [14, 8, 12, 12]);
  assert.equal((await track(frame(3, null))).lost, true);
  assert.equal((await track(frame(4, 12))).lost, false);
});

test('Wuji contact and slipping evidence uses settled targets and separates feedback gaps', () => {
  const sensor = handCurve({ fingers: ['thumb', 'index'], window_s: 0.8, drop_m: 0.003, error_rad: 0.12 });
  function sample(time, gap, error, goal = 1) {
    const target = Array(20).fill(goal);
    const angles = target.slice();
    angles[4] -= error;
    return sensor.sample({ time, angles, target, tips: [0, 0, 0, gap, 0, 0], effort: Array(20).fill(-0.1) });
  }
  for (let i = 0; i < 6; i++) assert(!sample(i / 10, 0.06 - 0.003 * i, 0.2, i / 5).alert);
  assert(!sample(0.6, 0.04, 0.2).alert);
  assert(!sample(0.7, 0.04, 0.2).alert);
  assert(!sample(0.8, 0.04, 0.2).alert);
  const contact = sample(0.9, 0.04, 0.2);
  assert.equal(contact.alert, 'contact_candidate');
  assert.deepEqual(contact.value.contact_candidates, ['index']);
  assert.deepEqual(contact.value.opposition, []);
  assert.equal(contact.value.effort.index, 0.1);
  const slip = sample(1, 0.035, 0.02);
  assert.equal(slip.alert, 'possible_slip');
  assert.ok(slip.value.warnings.includes('closing_trend'));
  assert(!sample(1.1, 0.034, 0.02).alert);
  assert.ok(sample(1.2, 0.033, 0.02).value.warnings.includes('contact_lost'));
  assert.equal(sensor.sample({ time: 1.3 }).alert, 'feedback_missing');
  assert(!sensor.sample({ time: 1.4 }).alert);
  assert(!sample(1.5, 0.01, 0.1).alert);
  assert.equal(sample(1.5, 0, 0.2), undefined);
  assert.equal(sample(3, 0.03, 0).value.gaps_m.index, 0.03);
  assert.equal(sensor.history.length, 1);
});

test('Wuji opposition requires concurrent settled thumb and finger evidence and resets on missing samples', () => {
  const curve = handCurve({ fingers: ['index', 'thumb', 'middle'], window_s: 1, drop_m: 0.003, error_rad: 0.12 });
  const angles = Array(20).fill(0);
  const target = angles.slice();
  target[0] = target[4] = 0.2;
  const sample = (time) => curve.sample({ time, angles, target, tips: [0, 0, 0, 0.04, 0, 0, 0.06, 0, 0] }).value;
  sample(0);
  sample(0.2);
  sample(0.3);
  assert.deepEqual(sample(0.4).opposition, ['index']);
  assert.deepEqual(curve.sample({ time: 0.5 }).value.opposition, []);
  assert.deepEqual(sample(0.6).opposition, []);
});

test('Wuji monitoring reports a measured closing trend without inventing targets or torque', () => {
  const curve = handCurve({ fingers: ['middle'], window_s: 1, drop_m: 0.003, error_rad: 0.12 });
  const point = (time) =>
    curve.sample({ time, angles: Array(20).fill(0), tips: [0, 0, 0, 0, 0, 0, 0.04 - time * 0.02, 0, 0] });
  point(0);
  point(0.2);
  point(0.3);
  const result = point(0.4);
  assert.equal(result.alert, 'closing_trend');
  assert.deepEqual(result.value.error_rad, {});
  assert.deepEqual(result.value.effort, {});
  assert.deepEqual(result.value.contact_candidates, []);
});

test('a sudden slip after a steady hold does not need a long downward trend', () => {
  const curve = gripCurve({ window_s: 1, closed_m: 0.002, drop_m: 0.002 });
  for (let i = 0; i < 8; ++i) assert(!curve.sample({ time: i / 10, width_m: 0.063 }).alert);
  assert.equal(curve.sample({ time: 0.8, width_m: 0.005 }).alert, 'closing_trend');
});

test('a close with a measured gap starts a grip watch that survives previews, rejection and idle time', async () => {
  let callback, result;
  const lifetime = new AbortController();
  const m = monitor({
    async rua() {
      return { json: JSON.stringify(result) };
    },
    ruaSensor(key, spec, revision, receive) {
      assert.equal(key, 'grip.left');
      callback = spec && ((value) => receive({ key, revision, value }));
    },
  }, {}, null, lifetime.signal);
  const send = async (args, reply) => {
    result = reply;
    return JSON.parse((await m.execute(JSON.stringify({ side: 'left', ...args }))).json);
  };
  const close = { op: 'gripper', opening: 'close' };
  const held = { width_m: 0.06263, effort: 3 };
  await send(close, { width_m: 0.001 });
  assert(!callback);
  await send(close, held);
  for (const [time, width_m] of [[0.8, 0.079], [0.85, 0.069], [0.9, 0.064], [1, held.width_m]])
    callback({ time, width_m });
  assert(!m.receive());
  assert.equal(m.snapshot().sensors['grip.left'].phase, 'settling');
  const settling = await send({ op: 'goto' }, { width_m: held.width_m, delta_width_m: -0.016 });
  assert(!settling.warning);
  callback({ time: 1.1, ...held });
  callback({ time: 1.21, ...held });
  assert.equal(m.compactDelay(), undefined);
  callback({ time: 1.25, ...held, width_m: held.width_m - 0.0015 });
  assert.equal(m.compactDelay(), undefined);
  const first = callback;
  await send({ op: 'goto', grip: 'open', dry_run: true }, { ok: true });
  await send({ op: 'goto', grip: 'open' }, { ok: false, submitted: false });
  assert.equal(callback, first);
  assert(!m.receive());
  callback({ time: 1.3, width_m: 0.059 });
  const drop = m.receive();
  assert.equal(drop.data.events[0].alert, 'closing_trend');
  drop.acknowledge();
  for (const [i, width_m] of [0.058, 0.0581, 0.056, 0.055, 0.055, 0.055].entries())
    callback({ time: 1.4 + i / 10, width_m });
  assert(!m.receive());
  assert.equal(m.snapshot().sensors['grip.left'].phase, 'settled');
  callback({ time: 7, width_m: 0, effort: 0 });
  const event = m.receive();
  assert.equal(event.data.events[0].alert, 'closed');
  event.acknowledge();
  const empty = await send({ op: 'goto' }, { ok: true, width_m: 0, delta_width_m: -0.06, error_m: 0.001 });
  assert(!empty.warning && !m.receive(), 'the closed event already reported this drop');
  await send({ op: 'gripper', opening: 0.078 }, { width_m: 0.078 });
  assert(!callback);
  await m.request({
    op: 'watch', kind: 'grip', side: 'left', enabled: true,
    window_s: 2, drop_m: 0.003, closed_m: 0.001,
  });
  const manual = callback;
  await send(close, held);
  await send({ op: 'arc', grip: 'open' }, { width_m: 0.104 });
  assert.equal(callback, manual);
  lifetime.abort();
  assert(!callback);
});

test('motion feedback reaches Python and the next model step even without printed output', async () => {
  const lifetime = new AbortController();
  const result = { ok: true, width_m: 0.00496, delta_width_m: -0.05775, effort: 0.061, error_m: 0.00039 };
  const background = [];
  const live = {
    ruaBackground(active) {
      background.push(active);
    },
    rua: async () => ({ json: JSON.stringify(result) }),
  };
  const evidence = evidenceStore([{}], {});
  const m = monitor(live, {}, null, lifetime.signal, {}, evidence);
  const payload = JSON.stringify({ op: 'goto', side: 'left' });
  const reply = JSON.parse((await m.execute(payload)).json);
  assert.equal(reply.ok, true);
  assert.equal(reply.warning, 'possible_slip');
  assert.match(evidence.changes(), /A1\.1 goto left .*possible_slip.*"delta_width_m":-0.05775/);
  assert.equal(m.receive().data.events[0].width_m, result.width_m);
  result.error_m = 0.04806;
  const manual = monitor(live, {}, null, lifetime.signal, { gripDetection: false });
  const feedback = JSON.parse((await manual.execute(payload)).json);
  assert.equal(feedback.warning, 'position_error');
  assert.equal(feedback.width_m, result.width_m);
  result.delta_width_m = 0;
  m.launch(payload);
  assert.match(evidence.changes(), /A1\.2 goto left .*pending/);
  assert.equal((await m.request({ op: 'wait' })).warning, 'position_error');
  await m.request({ op: 'finish', motion: 'completed' });
  await m.request({ op: 'collect' });
  assert.deepEqual(background, [true, false]);
  assert.match(evidence.changes(), /A1\.2 goto left .*position_error.*"error_m":0.04806.*"effort":0.061/);
  assert.equal(evidence.changes(), '');
  assert.equal(m.receive().data.events.at(-1).alert, 'position_error');
  lifetime.abort();
});
