import { requestMessages } from './messages.mjs';
import { getStore } from '@edgeone/pages-blob';
import { authorized, json, sameOrigin } from './access.mjs';

const lifetime = 5 * 60 * 1000;
const options = { cacheControl: 'no-store' };
const roomPattern = /^\d{13}-[a-f0-9]{24}$/;
const credentialPattern = /^[a-f0-9]{64}$/;
const suffixes = ['meta', 'joined', 'offer', 'answer', 'ended'];
let storage;
const defaultStore = (options) => (storage ??= getStore(options));
const randomHex = (length) =>
  Array.from(crypto.getRandomValues(new Uint8Array(length)), (value) =>
    value.toString(16).padStart(2, '0'),
  ).join('');

async function clean(store) {
  const { blobs } = await store.list({ prefix: 'rooms/', paginate: false, limit: 40, consistency: 'strong' });
  await Promise.all(
    blobs
      .filter(({ key }) => Number(key.split('/')[1]?.split('-')[0]) < Date.now())
      .map(({ key }) => store.delete(key)),
  );
}

export async function phoneRequest({ request, env }, storeFactory = defaultStore) {
  const errors = requestMessages(request);
  const url = new URL(request.url);
  const publicHost = request.headers.get('eo-pages-host');
  if (publicHost) url.href = `https://${publicHost}${url.pathname}${url.search}`;
  if (!(await authorized(request, env, url.host))) return json({ error: errors.auth }, 401);
  if (!sameOrigin(request, url.origin)) return json({ error: errors.crossSite }, 403);
  const path = url.pathname.replace(/\/+$/, '');
  if (path === '/api/phone/config' && request.method === 'GET')
    return json({ origin: url.origin, version: 1, transport: 'http' });
  try {
    const store = storeFactory({ name: 'playground-phone', consistency: 'strong' });
    if (path === '/api/phone/rooms' && request.method === 'POST') {
      await clean(store);
      const expiresAt = Date.now() + lifetime;
      const id = `${expiresAt}-${randomHex(12)}`;
      const credentials = { desktop: randomHex(32), phone: randomHex(32) };
      await store.setJSON(`rooms/${id}/meta`, { expiresAt, host: url.host, credentials }, options);
      const ownerToken = `${id}.${credentials.desktop}`,
        phoneToken = `${id}.${credentials.phone}`;
      return json({ id, expiresAt, ownerToken, phoneToken }, 201);
    }
    if (path !== '/api/phone/signal') return json({ error: errors.phoneRoute }, 404);
    if (!['GET', 'POST', 'DELETE'].includes(request.method)) return json({ error: errors.method }, 405);
    const [room, credential, extra] = (
      request.headers.get('authorization')?.replace(/^Bearer /, '') || ''
    ).split('.');
    if (!roomPattern.test(room) || !credentialPattern.test(credential) || extra !== undefined)
      return json({ error: errors.phoneExpired }, 401);
    const prefix = `rooms/${room}/`;
    const meta = await store.get(`${prefix}meta`, { type: 'json' });
    if (!meta || meta.expiresAt <= Date.now() || meta.host !== url.host)
      return json({ error: errors.phoneEnded }, 410);
    const role = ['desktop', 'phone'].find((role) => meta.credentials?.[role] === credential);
    if (!role) return json({ error: errors.credential }, 401);
    if (request.method === 'DELETE') {
      if (role === 'desktop') await Promise.all(suffixes.map((suffix) => store.delete(prefix + suffix)));
      else await store.setJSON(`${prefix}ended`, true, options);
      return json({ ok: true });
    }
    if (request.method === 'GET') {
      const names = role === 'desktop' ? ['ended', 'joined', 'answer'] : ['ended', 'offer'];
      const values = await Promise.all(names.map((name) => store.get(prefix + name, { type: 'json' })));
      const state = Object.fromEntries(names.map((name, index) => [name, values[index]]));
      if (state.ended) return json({ messages: [{ type: 'ended', reason: errors.phoneEnded }] });
      const messages = [];
      if (state.joined) messages.push({ type: 'peer-joined' });
      const description = state.answer || state.offer;
      if (description) messages.push({ type: 'signal', description });
      return json({ messages });
    }
    const text = await request.text();
    if (text.length > 65536) return json({ error: errors.messageTooLong }, 413);
    let message;
    try {
      message = JSON.parse(text);
    } catch {
      return json({ error: errors.messageInvalid }, 400);
    }
    if (message.type === 'join') {
      if (role === 'phone') await store.setJSON(`${prefix}joined`, true, options);
    } else if (message.type === 'signal') {
      const type = role === 'desktop' ? 'offer' : 'answer';
      if (
        message.description?.type !== type ||
        typeof message.description.sdp !== 'string' ||
        message.description.sdp.length > 60000
      )
        return json({ error: errors.offerInvalid }, 400);
      await store.setJSON(prefix + type, { type, sdp: message.description.sdp }, options);
    } else return json({ error: errors.pairingUnsupported }, 400);
    return json({ ok: true });
  } catch (error) {
    console.error('Phone signaling storage:', error.message);
    return json({ error: errors.phoneStore }, 503);
  }
}
