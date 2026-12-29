import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openRobot } from '../../src/sim2real/connection.js';

test('recording and live preview share a lens without redrawing the previous frame', async (t) => {
  const sent = [];
  const channel = { send: (data) => sent.push(JSON.parse(data)) };
  const original = globalThis.RTCPeerConnection;
  globalThis.RTCPeerConnection = class {
    createDataChannel() {
      return channel;
    }
  };
  t.after(() => (globalThis.RTCPeerConnection = original));
  const connection = openRobot({});
  const read = (after) => connection.request('camera', { name: 'head', preview: true, after });
  const reply = (id, sequence) => channel.onmessage({ data: JSON.stringify({ id, result: { sequence } }) });

  const recording = read();
  const preview = read(7);
  assert.equal(sent.length, 1);
  reply(sent[0].id, 7);
  assert.equal((await recording).sequence, 7);
  assert.equal(sent[1].after, 7);
  const observation = read();
  assert.equal(sent.length, 2);
  reply(sent[1].id, 8);
  assert.equal((await preview).sequence, 8);
  assert.equal((await observation).sequence, 8);
});
