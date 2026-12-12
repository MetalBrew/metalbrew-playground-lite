import { requestMessages } from '../edgeone/messages.mjs';
import { authorized, json, sameOrigin } from '../edgeone/access.mjs';
import { readText, SizeLimit } from '../edgeone/http-body.mjs';

export const roboapiPrefix = '/api/roboapi';
const upstream = 'https://api.pokebot.com/v1';
const routes = {
  GET: /^\/(?:models(?:\/[A-Za-z0-9._-]{1,128}\/schema)?|sessions\/[A-Za-z0-9_-]{1,128}(?:\/turns\/[1-9]\d{0,15})?)$/,
  POST: /^\/(?:sessions(?:\/[A-Za-z0-9_-]{1,128}\/close)?|chat\/completions)$/,
};
const requestLimit = 2 * 1024 * 1024, responseLimit = 4 * 1024 * 1024;
const clients = new Map();
let inFlight = 0;

export async function roboapiRequest({ request, env, publicOrigin = new URL(request.url).origin, clientId }, fetchUpstream = fetch) {
  const errors = requestMessages(request);
  const url = new URL(request.url), { method, headers } = request;
  const path = url.pathname.slice(roboapiPrefix.length);
  const site = headers.get('sec-fetch-site');
  if (headers.get('x-playground-roboapi') !== '1' || !sameOrigin(request, publicOrigin) || site && site !== 'same-origin') return json({ error: errors.sameOriginRoboAPI }, 403);
  if (!await authorized(request, env, new URL(publicOrigin).host)) return json({ error: errors.auth }, 401);
  if (!url.pathname.startsWith(`${roboapiPrefix}/`) || url.search || !Object.hasOwn(routes, method) || !routes[method].test(path)) return json({ error: errors.roboRoute }, 404);
  const authorization = headers.get('authorization') || '';
  if (!/^Bearer [!-~]{1,512}$/.test(authorization)) return json({ error: errors.apiKeyMissing }, 401);
  if (method === 'POST' && !/^application\/json\s*(?:;|$)/i.test(headers.get('content-type') || '')) return json({ error: errors.jsonRequired }, 415);

  const active = clientId ? clients.get(clientId) ?? 0 : 0;
  if (inFlight >= 12 || active >= 4) return json({ error: errors.roboBusy }, 503, { 'Retry-After': '1' });
  const timeout = AbortSignal.timeout(25_000), clientSignal = request.signal;
  const signal = clientSignal instanceof AbortSignal ? AbortSignal.any([clientSignal, timeout]) : timeout;
  inFlight++;
  if (clientId) clients.set(clientId, active + 1);
  try {
    let body;
    if (method === 'POST') {
      try {
        body = await readText(request, requestLimit, signal);
        const data = JSON.parse(body);
        if (!data || typeof data !== 'object' || Array.isArray(data) || data.stream) return json({ error: errors.jsonObjectOnly }, 400);
        body = JSON.stringify(data);
      } catch (error) {
        if (signal.aborted) throw error;
        if (error instanceof SizeLimit) return json({ error: errors.roboTooLarge }, 413);
        return json({ error: errors.roboInvalid }, 400);
      }
    }
    const result = await fetchUpstream(`${upstream}${path}`, {
      method, headers: { Authorization: authorization, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body, signal, redirect: 'error', cache: 'no-store',
    });
    const text = await readText(result, responseLimit, signal);
    const secret = authorization.slice(7);
    const redact = (value) => value.replaceAll(secret, '[redacted]');
    const requestId = result.headers.get('x-request-id') ?? result.headers.get('x-oneapi-request-id');
    const retryAfter = result.headers.get('retry-after');
    const responseHeaders = {
      'X-Content-Type-Options': 'nosniff',
      ...(requestId && /^[!-~]{1,256}$/.test(requestId) ? { 'X-Request-ID': redact(requestId) } : {}),
      ...(retryAfter && /^\d{1,10}$/.test(retryAfter) && !retryAfter.includes(secret) ? { 'Retry-After': retryAfter } : {}),
    };
    let data;
    try { data = JSON.parse(text); }
    catch { return json({ error: errors.upstreamJson }, result.ok ? 502 : result.status, responseHeaders); }
    const redactJSON = (value) => {
      if (typeof value === 'string') return redact(value);
      if (Array.isArray(value)) return value.map(redactJSON);
      if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [redact(key), redactJSON(item)]));
      return value;
    };
    return json(redactJSON(data), result.status, responseHeaders);
  } catch {
    return signal.aborted ? json({ error: errors.upstreamTimeout }, 504) : json({ error: errors.upstreamFailed }, 502);
  } finally {
    inFlight--;
    if (clientId) {
      const remaining = clients.get(clientId) - 1;
      if (remaining) clients.set(clientId, remaining);
      else clients.delete(clientId);
    }
  }
}
