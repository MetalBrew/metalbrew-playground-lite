import { requestMessages } from './messages.mjs';
import { isIP } from 'node:net';
import { getStore } from '@edgeone/pages-blob';
import { authorized, json, sameOrigin } from './access.mjs';
import { readText } from './http-body.mjs';

export const robotPrefix = '/api/sim2real';
const lifetime = 5 * 60_000;
const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const tokenPattern = /^[a-f0-9]{48}$/;
const roomPattern = /^\d{13}-[a-f0-9]{48}$/;
const token = () => [...crypto.getRandomValues(new Uint8Array(24))].map((n) => n.toString(16).padStart(2, '0')).join('');
const digest = async (value) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))), (n) => n.toString(16).padStart(2, '0')).join('');
function pairingCode() {
  for (;;) {
    const code = [...crypto.getRandomValues(new Uint8Array(8))].filter((n) => n < 252)
      .slice(0, 4).map((n) => alphabet[n % alphabet.length]).join('');
    if (code.length === 4 && /[0-9]/.test(code) && /[A-Z]/.test(code)) return code;
  }
}
const options = { cacheControl: 'no-store' };
const nativeRoutes = new Set(['register', 'poll', 'answer', 'close']);
export function robotNativeRoute(path) {
  return path.startsWith(robotPrefix + '/') && nativeRoutes.has(path.slice(robotPrefix.length + 1));
}

async function reap(store, prefix, expired) {
  const { blobs } = await store.list({ prefix, limit: 32, paginate: false, consistency: 'strong' });
  await Promise.all(blobs.filter(({ key }) => expired(key.split('/')[1])).map(({ key }) => store.delete(key)));
}

export async function robotSignal({ request, env, clientId, storeFactory = getStore }) {
  const errors = requestMessages(request);
  const url = new URL(request.url);
  const publicHost = request.headers.get('eo-pages-host');
  if (publicHost) url.href = `https://${publicHost}${url.pathname}`;
  const route = url.pathname.slice(robotPrefix.length + 1);
  const native = robotNativeRoute(url.pathname);
  if (!sameOrigin(request, url.origin) || (native && request.headers.has('origin'))) return json({ error: errors.crossSite }, 403);
  if (!native && !await authorized(request, env, url.host)) return json({ error: errors.auth }, 401);
  if (route === 'config' && request.method === 'GET') return json({ version: 1 });
  if (request.method !== 'POST') return json({ error: errors.method }, 405);
  let body;
  try { body = JSON.parse(await readText(request, 60_000, AbortSignal.timeout(5000))); }
  catch { return json({ error: errors.simMessageInvalid }, 400); }
  if (!body || typeof body !== 'object') return json({ error: errors.simMessageInvalid }, 400);
  try {
    const store = storeFactory({ name: 'playground-sim2real', consistency: 'strong' });
    const read = (key) => store.get(key, { type: 'json', consistency: 'strong' });
    const write = (key, value) => store.setJSON(key, value, options);
    if (route === 'register' || route === 'paths' || route === 'join') {
      if (route === 'register' && env?.PLAYGROUND_SIM2REAL_DEVICE_KEY && request.headers.get('authorization') !== `Bearer ${env.PLAYGROUND_SIM2REAL_DEVICE_KEY}`) return json({ error: errors.deviceUnauthorized }, 401);
      const bucket = Math.floor(Date.now() / lifetime);
      const source = (await digest(clientId || 'unknown')).slice(0, 24);
      const prefix = `attempt/${bucket}/${route}/${source}/`;
      const limit = route === 'register' ? 30 : 12;
      const roomForCode = async (code) => (await read(`code/${bucket}/${code}`)) ?? await read(`code/${bucket - 1}/${code}`);
      const count = async () => (await store.list({ prefix, limit: limit + 1, paginate: false, consistency: 'strong' })).blobs.length;
      if (await count() >= limit) return json({ error: errors.pairingRate }, 429);
      await write(prefix + token(), true);
      if (await count() > limit) return json({ error: errors.pairingRate }, 429);
      if (route === 'register') {
        const paths = body.paths ?? [];
        if (!Array.isArray(paths) || paths.length > 16 || paths.some((path) =>
          typeof path?.address !== 'string' || !isIP(path.address) || typeof path.ethernet !== 'boolean'
        ) || new Set(paths.map(({ address }) => address)).size !== paths.length) {
          return json({ error: errors.addressInvalid }, 400);
        }
        await Promise.all([
          reap(store, 'room/', (value) => Number(value.split('-')[0]) <= Date.now()),
          reap(store, 'attempt/', (value) => Number(value) < bucket),
          reap(store, 'code/', (value) => Number(value) < bucket - 1),
        ]);
        const expiry = Date.now() + lifetime;
        const device = token(), room = `${expiry}-${token()}`;
        for (let i = 0; i < 6; i++) {
          const code = pairingCode(), key = `code/${bucket}/${code}`;
          const previous = await roomForCode(code);
          if (previous?.expiry > Date.now()) continue;
          await write(`room/${room}/meta`, { expiry, device: await digest(device), paths });
          await write(key, { room, expiry });
          if ((await read(key))?.room === room) return json({ code, device, room, expiry }, 201);
        }
        return json({ error: errors.regenerate }, 409);
      }
      const code = typeof body.code === 'string' ? body.code.toUpperCase() : '';
      if (!/^[A-Z0-9]{4}$/.test(code)) return json({ error: errors.pairingCode }, 400);
      const active = await roomForCode(code);
      if (!active || active.expiry <= Date.now() || await read(`room/${active.room}/closed`)) return json({ error: errors.codeInvalid }, 410);
      const meta = await read(`room/${active.room}/meta`);
      if (!meta || meta.expiry <= Date.now()) return json({ error: errors.pairingExpired }, 410);
      const paths = meta.paths ?? [];
      if (route === 'paths') return json({ paths });
      const address = body.address;
      if (address !== undefined && !paths.some((path) => path.address === address)) {
        return json({ error: errors.candidateAddress }, 400);
      }
      if (typeof body.sdp !== 'string' || !body.sdp.startsWith('v=0')) return json({ error: errors.sdpInvalid }, 400);
      const claim = token(), peer = token();
      await write(`room/${active.room}/offers/${claim}`, { sdp: body.sdp, peer: await digest(peer), ...(address ? { address } : {}) });
      return json({ room: active.room, claim, peer, expiry: active.expiry }, 201);
    }

    const { room, claim } = body;
    const credential = request.headers.get('authorization')?.replace(/^Bearer /, '') || '';
    if (!roomPattern.test(room) || !tokenPattern.test(credential)) return json({ error: errors.sessionInvalid }, 400);
    const prefix = `room/${room}/`;
    const meta = await read(prefix + 'meta');
    if (!meta || meta.expiry <= Date.now()) return json({ error: errors.pairingExpired }, 410);
    const hash = await digest(credential);
    if (native && meta.device !== hash) return json({ error: errors.sessionUnauthorized }, 401);
    if (route === 'close') {
      await write(prefix + 'closed', true);
      return json({ ok: true });
    }
    if (route === 'poll') {
      if (await read(prefix + 'closed')) return json({ offer: null });
      const { blobs } = await store.list({ prefix: prefix + 'offers/', limit: 16, paginate: false, consistency: 'strong' });
      const first = blobs[0];
      if (!first) return json({ offer: null });
      const offer = await read(first.key);
      return json({ offer: offer ? { claim: first.key.split('/').at(-1), sdp: offer.sdp, address: offer.address } : null });
    }
    if (!tokenPattern.test(claim)) return json({ error: errors.pairingRequestInvalid }, 400);
    const offer = await read(prefix + 'offers/' + claim);
    if (!offer || (!native && offer.peer !== hash)) return json({ error: errors.requestUnauthorized }, 401);
    if (route === 'answer') {
      if (typeof body.sdp !== 'string' || !body.sdp.startsWith('v=0')) return json({ error: errors.sdpInvalid }, 400);
      if (await read(prefix + 'closed')) return json({ error: errors.codeUsed }, 409);
      await write(prefix + 'answer', { claim, sdp: body.sdp });
      await write(prefix + 'closed', true);
      return json({ ok: true });
    }
    if (route === 'result') {
      const answer = await read(prefix + 'answer');
      if (answer && answer.claim !== claim) return json({ error: errors.codeUsed }, 410);
      return json({ sdp: answer?.sdp || null });
    }
    return json({ error: errors.phoneRoute }, 404);
  } catch (error) {
    console.error('Sim2Real signaling:', error.message);
    return json({ error: errors.signalUnavailable }, 503);
  }
}
