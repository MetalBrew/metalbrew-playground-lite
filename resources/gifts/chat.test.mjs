import assert from 'node:assert/strict';
import test from 'node:test';
import { revokeGift } from '../../src/authoring/api-config.js';

const profile = { baseUrl: 'https://llm.example/v1', apiKey: 'test-key', model: 'test-model' };

test('five ASCII characters fall through unless this visit can redeem and the server accepts', async (t) => {
  const { redeemGift } = await import('../../src/authoring/gifts.js');
  const requests = [];
  const previous = globalThis.window;
  globalThis.window = new EventTarget();
  t.after(() => {
    globalThis.window = previous;
  });
  t.mock.method(globalThis, 'fetch', async (_, { body }) => {
    const { code } = JSON.parse(body);
    requests.push(code);
    return code === ' 123 '
      ? Response.json({ speechKey: 'voice', overwrite: false })
      : Response.json({ error: 'invalid' }, { status: 400 });
  });
  const attempt = (code, config) => redeemGift(code, config, () => {});
  assert.equal(await attempt('hello', profile), false);
  assert.equal(await attempt('你好abc', {}), false);
  assert.equal(await attempt('hello', { ...profile, apiKey: ' ' }), false);
  assert.equal(await attempt('12345', { ...profile, model: '' }), false);
  assert.equal(await attempt(' 123 ', { ...profile, baseUrl: '' }), true);
  revokeGift();
  assert.equal(await attempt('again', {}), false);
  assert.deepEqual(requests, ['hello', '12345', ' 123 ']);
});
