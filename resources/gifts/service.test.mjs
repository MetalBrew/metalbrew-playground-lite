import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { giftRequest } from './service.mjs';
import {
  applyGift,
  loadAPI,
  loadSpeechKey,
  revokeGift,
  saveAPI,
  saveSpeechKey,
  temporaryAPI,
} from '../../src/authoring/api-config.js';
import { decodeCode, displayCode, isGiftCode } from '../../src/authoring/gift-format.js';

const origin = 'https://lite.example';
const env = { ADMIN_PASSWORD: randomUUID(), GIFT_STORAGE_KEY: randomBytes(32).toString('hex') };
const profile = { baseUrl: 'https://llm.example/v1', apiKey: 'test-key', model: 'test-model' };
const example = { action: 'create', code: 'P@3!?', ...profile, speechKey: 'test-voice', overwrite: false };
let ip = 0;
function setup() {
  const rows = new Map(),
    clientIp = '192.0.2.' + ++ip;
  const store = {
    async set(key, value) {
      rows.set(key, value);
    },
    async setJSON(key, value) {
      rows.set(key, value);
    },
    async get(key) {
      return rows.get(key);
    },
    async delete(key) {
      rows.delete(key);
    },
    async list({ prefix, limit }) {
      return {
        blobs: [...rows.keys()]
          .filter((key) => key.startsWith(prefix))
          .slice(0, limit)
          .map((key) => ({ key })),
      };
    },
  };
  async function send(body, options = {}) {
    const request = new Request(origin + '/api/gifts', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', ...options.headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    const res = await giftRequest(
      { request, env: { ...env, ...options.env }, clientIp: options.ip ?? clientIp },
      store,
    );
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const data = await res.json();
    if (!res.ok) assert.deepEqual(Object.keys(data), ['error']);
    return { status: res.status, data };
  }
  async function admin(body, status = 200) {
    const result = await send({ password: env.ADMIN_PASSWORD, ...body });
    assert.equal(result.status, status);
    assert.doesNotMatch(JSON.stringify(result.data), /test-key|test-voice/);
    return result.data;
  }
  return { admin, rows, send };
}

test('admin access, strict code, origin, storage and per-source throttling', async () => {
  const { send, admin } = setup();
  for (const code of ['αlpha', '1234', '123456', null, 12345])
    assert.equal((await send({ code })).status, 400);
  for (const raw of ['{"code":"12345","code":"56789"}', '{"code":"12345","limit":0}', '{}', 'null', 'bad']) {
    assert.equal((await send(raw)).status, 400);
  }
  assert.equal((await send(example)).status, 403);
  assert.equal((await send(example, { env: { ADMIN_PASSWORD: '' } })).status, 503);
  assert.equal(
    (await send({ ...example, password: env.ADMIN_PASSWORD }, { env: { GIFT_STORAGE_KEY: '' } })).status,
    503,
  );
  assert.deepEqual(
    (await send({ action: 'list', password: env.ADMIN_PASSWORD }, { env: { GIFT_STORAGE_KEY: '' } })).data,
    { gifts: null },
  );
  assert.equal((await send(example, { headers: { origin: 'https://other.example' } })).status, 403);
  assert.equal((await send(example, { headers: { 'content-type': 'text/plain' } })).status, 415);
  for (const change of [
    { note: 1 },
    { note: 'x'.repeat(161) },
    { limit: -1 },
    { limit: 1.5 },
    { overwrite: 1 },
    { apiKey: '', speechKey: '' },
    { baseUrl: 'http://llm.test' },
    { baseUrl: 'https://user:pass@llm.test/' },
  ])
    await admin({ ...example, ...change }, 400);
  for (let i = 0; i < 5; i++) assert.equal((await send({ code: 'wrong' })).status, 401);
  assert.equal((await send({ code: 'again' })).status, 429);
});

test('encrypted records, quota changes, key preservation and revocation', async () => {
  const { admin, send, rows } = setup();
  let row = await admin(example);
  assert.equal(row.limit, null);
  await admin(example, 409);
  assert.doesNotMatch(JSON.stringify([...rows]), /P@3|test-key|test-voice|llm.example/);
  const redeem = () => send({ code: example.code });
  assert.deepEqual((await redeem()).data, { llm: profile, speechKey: 'test-voice', overwrite: false });
  assert.equal((await redeem()).status, 200);
  await admin({ ...row, action: 'update', baseUrl: 'https://another.example' }, 400);
  row = await admin({ ...row, action: 'update', limit: 1 });
  assert.equal(row.count, 2);
  assert.equal((await redeem()).status, 401);
  row = await admin({ ...row, action: 'update', limit: 3, overwrite: true, apiKey: '' });
  assert.deepEqual((await redeem()).data, { speechKey: 'test-voice', overwrite: true });
  assert.equal((await admin({ action: 'list' })).gifts[0].count, 3);
  await admin({ ...row, action: 'delete' });
  assert.equal((await redeem()).status, 401);
  assert.deepEqual(await admin({ action: 'list' }), { gifts: [] });
});

test('notes stay private and only admins can read the current keys without redeeming', async () => {
  const { admin, send, rows } = setup();
  const row = await admin({ ...example, note: '  试用班  ' });
  assert.equal(row.note, '试用班');
  assert.doesNotMatch(JSON.stringify([...rows]), /试用班/);
  const keys = { action: 'keys', code: row.code, revision: row.revision };
  assert.equal((await send(keys)).status, 403);
  const read = (params) => send({ ...params, password: env.ADMIN_PASSWORD });
  assert.deepEqual((await read(keys)).data, { apiKey: profile.apiKey, speechKey: example.speechKey });
  assert.deepEqual((await admin({ action: 'list' })).gifts, [row]);
  assert.deepEqual((await send({ code: row.code })).data, {
    llm: profile,
    speechKey: example.speechKey,
    overwrite: false,
  });
  const updated = await admin({ ...row, action: 'update', note: '第二批', speechKey: '' });
  assert.equal(updated.note, '第二批');
  assert.equal(updated.count, 1);
  assert.equal((await read(keys)).status, 409);
  assert.deepEqual((await read({ ...keys, revision: updated.revision })).data, { apiKey: profile.apiKey });
  assert.equal((await admin({ ...updated, action: 'update', note: '' })).note, '');
});

test('separate requests cannot exceed the last remaining redemption', async () => {
  const { admin, send } = setup();
  await admin({ ...example, limit: 1 });
  const responses = await Promise.all(
    Array.from({ length: 4 }, (_, i) => send({ code: example.code }, { ip: '198.51.100.' + i })),
  );
  assert.equal(responses.filter((result) => result.status === 200).length, 1);
  assert.equal((await admin({ action: 'list' })).gifts[0].count, 1);
});

test('exact ASCII round trip including reserved commands and whitespace', () => {
  for (const code of ['/stop', 'AbC?!', ' 123 ', '\x00\x7f\nxy', '\\x012', '\\x01 ']) {
    assert.ok(isGiftCode(code));
    assert.equal(decodeCode(displayCode(code)), code);
    assert.equal(decodeCode(displayCode(code, true)), code);
  }
});

test('temporary model and speech edits stay in memory and undo independently of saved settings', (t) => {
  const saved = new Map();
  const storage = {
    getItem: (key) => saved.get(key),
    setItem: (key, value) => saved.set(key, value),
    removeItem: (key) => saved.delete(key),
  };
  for (const [name, value] of Object.entries({ window: new EventTarget(), localStorage: storage })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() =>
      descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name],
    );
  }
  saveAPI({ ...profile, apiKey: 'mine' });
  saveSpeechKey('personal');
  const before = [...saved];
  applyGift({ llm: profile, speechKey: 'voice', overwrite: false });
  saveAPI({ ...loadAPI(), model: 'another-model' });
  saveSpeechKey('edited');
  assert.deepEqual(before, [...saved]);
  assert.equal(loadAPI().model, 'another-model');
  assert.equal(loadSpeechKey(), 'edited');
  applyGift({ speechKey: 'saved', overwrite: true });
  assert.deepEqual(temporaryAPI(), { llm: true, speech: false });
  revokeGift();
  assert.equal(loadAPI().apiKey, 'mine');
  assert.equal(loadSpeechKey(), 'saved');
});
