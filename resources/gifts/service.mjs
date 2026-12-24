import { randomUUID } from 'node:crypto';
import { authorized, json, sameOrigin } from '../edgeone/access.mjs';
import { checkAdmin } from '../edgeone/admin.mjs';
import { readText, SizeLimit } from '../edgeone/http-body.mjs';
import { requestMessages } from '../edgeone/messages.mjs';
import { giftNoteLimit, giftProfile, isGiftCode } from '../../src/authoring/gift-format.js';
import { reserveAttempt } from './rate-limit.mjs';
import { giftStore } from './store.mjs';

const reject = (status) => {
  throw Object.assign(Error(), { status });
};
const summary = ({ code, revision, count, limit, note = '', profile }) => ({
  code,
  revision,
  count,
  limit,
  note,
  overwrite: profile.overwrite,
  baseUrl: profile.llm?.baseUrl,
  model: profile.llm?.model,
  speech: !!profile.speechKey,
});

function configure(body, previous) {
  const { code, limit = null, overwrite, baseUrl, model, note = '' } = body;
  if (typeof note !== 'string' || note.length > giftNoteLimit) reject(400);
  if (limit !== null && (!Number.isSafeInteger(limit) || limit < 0)) reject(400);
  const apiKey = body.apiKey ?? previous?.profile.llm?.apiKey;
  const speechKey = body.speechKey ?? previous?.profile.speechKey;
  let profile;
  try {
    profile = giftProfile({ apiKey, baseUrl, model, speechKey, overwrite });
  } catch {
    reject(400);
  }
  if (
    previous?.profile.llm &&
    profile.llm &&
    !body.apiKey &&
    profile.llm.baseUrl !== previous.profile.llm.baseUrl
  )
    reject(400);
  return {
    code,
    revision: randomUUID(),
    count: previous?.count ?? 0,
    limit,
    note: note.trim(),
    profile,
    created: previous?.created ?? Date.now(),
  };
}

export async function giftRequest(context, store) {
  const { request, env, clientIp } = context;
  const errors = requestMessages(request);
  const url = new URL(request.url),
    { headers } = request;
  const host = headers.get('eo-pages-host');
  if (host && !/^[A-Za-z0-9.-]+$/.test(host)) return json({ error: errors.requestAddress }, 400);
  const origin = host ? 'https://' + host.toLowerCase() : url.origin;
  if (url.pathname !== '/api/gifts' || url.search) return json({ error: errors.requestAddress }, 404);
  if (request.method !== 'POST') return json({ error: errors.methodUnsupported }, 405);
  if (
    headers.get('origin') !== origin ||
    !sameOrigin(request, origin) ||
    ![null, 'same-origin'].includes(headers.get('sec-fetch-site'))
  )
    return json({ error: errors.sameOrigin }, 403);
  if (
    !/^application\/json\s*(?:;|$)/i.test(headers.get('content-type') || '') ||
    headers.has('content-encoding')
  )
    return json({ error: errors.jsonRequired }, 415);
  try {
    if (!(await authorized(request, env, new URL(origin).host))) return json({ error: errors.auth }, 401);
    const raw = await readText(request, 8192, AbortSignal.timeout(3000));
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      reject(400);
    }
    if (!body || typeof body !== 'object') reject(400);
    const { code, action } = body;
    if (action !== undefined) await checkAdmin(context, store, body.password);
    const secret = env?.GIFT_STORAGE_KEY ?? process.env.GIFT_STORAGE_KEY;
    if (action === 'list' && !secret) return json({ gifts: null });
    const gifts = giftStore(store, secret);
    if (action === undefined) {
      if (!isGiftCode(code) || !/^\s*\{\s*"code"\s*:\s*"(?:[^"\\]|\\.)*"\s*\}\s*$/.test(raw)) reject(400);
      const retry = await reserveAttempt(store, clientIp, AbortSignal.timeout(6500));
      if (retry) return json({ error: errors.attemptsTooMany }, 429, { 'Retry-After': String(retry) });
      const record = await gifts.change(code, (previous) => {
        if (!previous || (previous.limit !== null && previous.count >= previous.limit)) reject(401);
        return { ...previous, count: previous.count + 1 };
      });
      return json(record.profile);
    }
    if (action === 'list') return json({ gifts: (await gifts.list()).map(summary) });
    if (!isGiftCode(code)) reject(400);
    if (action === 'keys') {
      const record = await gifts.get(code);
      if (!record || record.revision !== body.revision) reject(409);
      return json({ apiKey: record.profile.llm?.apiKey, speechKey: record.profile.speechKey });
    }
    if (!['create', 'update', 'delete'].includes(action)) reject(400);
    const record = await gifts.change(code, (previous) => {
      if (action === 'create' ? previous : !previous || previous.revision !== body.revision) reject(409);
      return action === 'delete' ? null : configure(body, previous);
    });
    return json(record ? summary(record) : { removed: true });
  } catch (error) {
    if (error instanceof SizeLimit) return json({ error: errors.giftTooLarge }, 413);
    if (error.name === 'TimeoutError') return json({ error: errors.giftTimeout }, 408);
    const status = error.status;
    if (status === 401) return json({ error: errors.giftDenied }, 401);
    if (status === 403) return json({ error: errors.password }, 403);
    if (status === 429 || status === 409) return json({ error: errors.attemptsTooMany }, status);
    if (status === 400) return json({ error: errors.giftInvalid }, 400);
    return json({ error: errors.giftUnavailable }, 503);
  }
}
