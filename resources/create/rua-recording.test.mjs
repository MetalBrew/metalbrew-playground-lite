import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewWindow } from '../../src/create/rua/recording.js';
import { sessionClock } from '../../src/create/rua/clock.js';
import { videoRing } from '../../src/create/rua/video.js';

test('SIM result anchors survive inference and align action, absolute and event windows', () => {
  const cameraNodes = { simulationTime: 52 };
  const clock = sessionClock({ cameraNodes }, { backend: 'sim' });
  const records = {
    actions: [{ id: 'A1.1', start: 10, end: 12 }],
    events: [{ id: 'E1.1', action: 'A1.1', time: 11 }],
  };
  cameraNodes.simulationTime = 64;
  clock.result();
  cameraNodes.simulationTime = 113;
  const window = (params) => {
    const { from, to } = reviewWindow({ count: 12, ...params }, records, clock.now(), clock.anchor);
    return [from, to];
  };
  for (const params of [
    {},
    { action: 'A1.1' },
    { origin: 'absolute', start: 10, end: 12 },
    { event: 'E1.1', start: -1, end: 1 },
    { origin: 'end', action: -1 },
  ])
    assert.deepEqual(window(params), [10, 12]);
  assert.deepEqual(window({ origin: 'now' }), [59, 61]);
  assert.throws(() => window({ count: 13 }));
  assert.throws(() => window({ interval: 0.02 }));
  cameraNodes.simulationTime = 125;
  assert.throws(() => window({}), /Outside retained/);
});

test('rolling video seeks retain a decodable prefix and drop whole groups under memory pressure', () => {
  const ring = videoRing(1000);
  for (let i = 0; i < 1250; i++)
    ring.push({ timestamp: Math.round((i * 1e6) / 15), byteLength: 1, type: i % 15 ? 'delta' : 'key' });
  const frames = ring.frames(23.3);
  assert.equal(frames[0].chunk.type, 'key');
  assert.equal(frames[0].time, 23);
  assert.ok(frames.length >= 900);
  ring.push({ timestamp: 84e6, byteLength: 999, type: 'key' });
  assert.equal(ring.bytes, 999);
});
