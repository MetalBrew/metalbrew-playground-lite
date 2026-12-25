import { requestMessages } from './messages.mjs';
import { randomInt } from 'node:crypto';
import { isIP } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { getStore } from '@edgeone/pages-blob';
import { authorized, json, sameOrigin } from './access.mjs';
import { readText } from './http-body.mjs';

export const robotPrefix = '/api/sim2real';
const lifetime = 5 * 60_000;
const negotiation = 25_000;
const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const tokenPattern = /^[a-f0-9]{48}$/;
const roomExpiry = (room) => Number(room.split('-')[0]);
const roomPattern = /^\d{13}-[a-f0-9]{48}$/;
const token = () =>
  [...crypto.getRandomValues(new Uint8Array(24))].map((n) => n.toString(16).padStart(2, '0')).join('');
const digest = async (value) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('');
function pairingCode() {
  for (;;) {
    const code = Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join('');
    if (/[0-9]/.test(code) && /[A-Z]/.test(code)) return code;
  }
}
const options = { cacheControl: 'no-store' };
let storage;
const defaultStore = (options) => (storage ??= getStore(options));
const nativeRoutes = new Set(['register', 'poll', 'answer', 'close']);
export function robotNativeRoute(path) {
  return path.startsWith(robotPrefix + '/') && nativeRoutes.has(path.slice(robotPrefix.length + 1));
}

async function reap(store, prefix, expired) {
  const { blobs } = await store.list({ prefix, limit: 12, paginate: false, consistency: 'strong' });
  await Promise.all(
    blobs.filter(({ key }) => expired(key.split('/')[1])).map(({ key }) => store.delete(key)),
  );
}

export async function robotSignal({
  request,
  env,
  clientId,
  storeFactory = defaultStore,
  makeCode = pairingCode,
}) {
  const errors = requestMessages(request);
  const url = new URL(request.url);
  const publicHost = request.headers.get('eo-pages-host');
  if (publicHost) url.href = `https://${publicHost}${url.pathname}`;
  const action = url.pathname.slice(robotPrefix.length + 1);
  const browser = action.startsWith('camera-');
  const route = browser ? action.slice(7) : action;
  if (browser && !nativeRoutes.has(route)) return json({ error: errors.phoneRoute }, 404);
  const native = robotNativeRoute(url.pathname);
  const publisher = native || browser;
  if (!sameOrigin(request, url.origin) || (native && request.headers.has('origin')))
    return json({ error: errors.crossSite }, 403);
  if (!native && !(await authorized(request, env, url.host))) return json({ error: errors.auth }, 401);
  if (route === 'config' && request.method === 'GET') return json({ version: 1 });
  if (request.method !== 'POST') return json({ error: errors.method }, 405);
  let body;
  try {
    body = JSON.parse(await readText(request, 60_000, AbortSignal.timeout(5000)));
  } catch {
    return json({ error: errors.simMessageInvalid }, 400);
  }
  if (!body || typeof body !== 'object') return json({ error: errors.simMessageInvalid }, 400);
  try {
    const store = storeFactory({ name: 'playground-sim2real', consistency: 'strong' });
    const read = (key) => store.get(key, { type: 'json', consistency: 'strong' });
    const write = (key, value) => store.setJSON(key, value, options);
    if (route === 'register' || route === 'paths' || route === 'join') {
      if (
        native &&
        env?.PLAYGROUND_SIM2REAL_DEVICE_KEY &&
        request.headers.get('authorization') !== `Bearer ${env.PLAYGROUND_SIM2REAL_DEVICE_KEY}`
      )
        return json({ error: errors.deviceUnauthorized }, 401);
      const bucket = Math.floor(Date.now() / lifetime);
      const source = (await digest(clientId || 'unknown')).slice(0, 24);
      const prefix = `attempt/${bucket}/${route}/${source}/`;
      const limit = route === 'register' ? 30 : 12;
      const roomForCode = async (code) => {
        const period = Math.floor(Date.now() / lifetime);
        const [current, previous] = await Promise.all([
          read(`code/${period}/${code}`),
          read(`code/${period - 1}/${code}`),
        ]);
        return current ?? previous;
      };
      const count = async () =>
        (await store.list({ prefix, limit: limit + 1, paginate: false, consistency: 'strong' })).blobs.length;
      if ((await count()) >= limit) return json({ error: errors.pairingRate }, 429);
      await write(prefix + token(), true);
      if (route === 'register') {
        if ((await count()) > limit) return json({ error: errors.pairingRate }, 429);
        const paths = body.paths ?? [];
        if (
          !Array.isArray(paths) ||
          paths.length > 16 ||
          paths.some(
            (path) =>
              typeof path?.address !== 'string' || !isIP(path.address) || typeof path.ethernet !== 'boolean',
          ) ||
          new Set(paths.map(({ address }) => address)).size !== paths.length
        ) {
          return json({ error: errors.addressInvalid }, 400);
        }
        const now = Date.now(),
          expiry = now + lifetime;
        const period = Math.floor(now / lifetime);
        const device = token(),
          room = `${expiry}-${token()}`;
        const registration = async () => {
          const meta = { expiry, device: await digest(device), paths, browser };
          for (let i = 0; i < 6; i++) {
            const code = makeCode();
            // Blob has no conditional put. Reserve an independent key before checking
            // competitors, then publish the mapping before releasing our reservation.
            const prefix = `reserve/${code}/`;
            const key = prefix + room;
            await write(key, true);
            try {
              const { blobs } = await store.list({ prefix, consistency: 'strong' });
              const live = blobs.filter(({ key }) => roomExpiry(key.slice(prefix.length)) > now);
              if (live.length !== 1 || live[0].key !== key) continue;
              const existing = await roomForCode(code);
              if (existing?.expiry > Date.now() || expiry <= Date.now()) continue;
              await write(`room/${room}/meta`, meta);
              await write(`code/${period}/${code}`, { room, expiry });
              return json({ code, device, room, expiry }, 201);
            } finally {
              await store.delete(key);
            }
          }
          return json({ error: errors.regenerate }, 409);
        };
        const cleanup = Promise.all([
          reap(store, 'room/', (value) => roomExpiry(value) + negotiation <= now),
          reap(store, 'attempt/', (value) => Number(value) < bucket),
          reap(store, 'code/', (value) => Number(value) < period - 1),
        ]).catch((error) => console.error('Sim2Real cleanup:', error.message));
        const [response] = await Promise.all([registration(), cleanup]);
        return response;
      }
      const code = typeof body.code === 'string' ? body.code.toUpperCase() : '';
      if (!/^[A-Z0-9]{4}$/.test(code)) return json({ error: errors.pairingCode }, 400);
      const [attempts, active] = await Promise.all([count(), roomForCode(code)]);
      if (attempts > limit) return json({ error: errors.pairingRate }, 429);
      if (!active || active.expiry <= Date.now()) return json({ error: errors.codeInvalid }, 410);
      const roomPrefix = `room/${active.room}/`;
      const [meta, closed] = await Promise.all([read(roomPrefix + 'meta'), read(roomPrefix + 'closed')]);
      if (closed) return json({ error: closed.claim ? errors.codeUsed : errors.codeInvalid }, 410);
      if (!meta || meta.expiry <= Date.now()) return json({ error: errors.pairingExpired }, 410);
      if (body.cameraNode !== 'auto' && !!meta.browser !== !!body.cameraNode)
        return json({ error: errors.codeInvalid }, 410);
      const paths = meta.paths ?? [];
      let address = body.address;
      if (route === 'paths' && !paths.some((path) => path.address === address)) {
        if (paths.length > 1) return json({ paths });
        address = paths[0]?.address;
      }
      if (address !== undefined && !paths.some((path) => path.address === address)) {
        return json({ error: errors.candidateAddress }, 400);
      }
      if (typeof body.sdp !== 'string' || !body.sdp.startsWith('v=0'))
        return json({ error: errors.sdpInvalid }, 400);
      const claim = token(),
        peer = token();
      await write(roomPrefix + 'offers/' + claim, {
        sdp: body.sdp,
        peer: await digest(peer),
        ...(address ? { address } : {}),
      });
      return json(
        { room: active.room, claim, peer, address, expiry: active.expiry, cameraNode: meta.browser },
        201,
      );
    }

    const { room, claim } = body;
    const credential = request.headers.get('authorization')?.replace(/^Bearer /, '') || '';
    if (!roomPattern.test(room) || !tokenPattern.test(credential))
      return json({ error: errors.sessionInvalid }, 400);
    const prefix = `room/${room}/`;
    const [meta, hash] = await Promise.all([read(prefix + 'meta'), digest(credential)]);
    if (!meta || meta.expiry + negotiation <= Date.now()) return json({ error: errors.pairingExpired }, 410);
    if (publisher && (!!meta.browser !== browser || meta.device !== hash))
      return json({ error: errors.sessionUnauthorized }, 401);
    if (route === 'close') {
      if (!(await read(prefix + 'closed'))) await write(prefix + 'closed', true);
      return json({ ok: true });
    }
    if (route === 'poll') {
      const until = Math.min(meta.expiry, Date.now() + 4000);
      let first;
      for (;;) {
        const { blobs } = await store.list({
          prefix: prefix + 'offers/',
          limit: 1,
          paginate: false,
          consistency: 'strong',
        });
        first = blobs[0];
        if (first) break;
        if (Date.now() >= until) {
          if (Date.now() >= meta.expiry) return json({ error: errors.pairingExpired }, 410);
          return json({ offer: null });
        }
        await delay(200, undefined, { signal: request.signal });
      }
      const [offer, closed] = await Promise.all([read(first.key), read(prefix + 'closed')]);
      if (closed) return json({ error: errors.codeUsed }, 410);
      return json({
        offer: offer ? { claim: first.key.split('/').at(-1), sdp: offer.sdp, address: offer.address } : null,
      });
    }
    if (!tokenPattern.test(claim)) return json({ error: errors.pairingRequestInvalid }, 400);
    const [offer, closed] = await Promise.all([read(prefix + 'offers/' + claim), read(prefix + 'closed')]);
    if (!offer || (!publisher && offer.peer !== hash))
      return json({ error: errors.requestUnauthorized }, 401);
    if (route === 'answer') {
      if (typeof body.sdp !== 'string' || !body.sdp.startsWith('v=0'))
        return json({ error: errors.sdpInvalid }, 400);
      if (closed) return json({ error: errors.codeUsed }, 409);
      await write(prefix + 'closed', { claim, sdp: body.sdp });
      return json({ ok: true });
    }
    if (route === 'result') {
      const until = Date.now() + 4000;
      let answer = closed;
      while (!answer && Date.now() < until) {
        await delay(100, undefined, { signal: request.signal });
        answer = await read(prefix + 'closed');
      }
      if (answer === true) return json({ error: errors.codeInvalid }, 410);
      if (answer && answer.claim !== claim) return json({ error: errors.codeUsed }, 410);
      return json({ sdp: answer?.sdp || null });
    }
    return json({ error: errors.phoneRoute }, 404);
  } catch (error) {
    if (request.signal.aborted) return new Response(null, { status: 499 });
    console.error('Sim2Real signaling:', error.message);
    return json({ error: errors.signalUnavailable }, 503);
  }
}
