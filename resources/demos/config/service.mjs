import { requestMessages } from '../../edgeone/messages.mjs';
import { timingSafeEqual } from 'node:crypto';
import { authorized, json, sameOrigin } from '../../edgeone/access.mjs';
import { readText, SizeLimit } from '../../edgeone/http-body.mjs';
import { isDemoPIN, normalizeDemoAPIConfig } from '../../../src/demos/config-format.js';
import { reserveDemoAttempt } from './rate-limit.mjs';

export const demoConfigPath = '/api/demo-config';
const unavailable = (errors) => json({ error: errors.demoUnavailable }, 503, { 'Retry-After': '5' });
let inFlight = 0;

export async function demoConfigRequest({ request, env, publicOrigin = new URL(request.url).origin, clientId, demoStore }) {
  const errors = requestMessages(request);
  const url = new URL(request.url), { headers, method } = request;
  if (url.pathname !== demoConfigPath || url.search) return json({ error: errors.requestAddress }, 404);
  if (method !== 'POST') return json({ error: errors.methodUnsupported }, 405, { Allow: 'POST' });
  const site = headers.get('sec-fetch-site');
  if (headers.get('origin') !== publicOrigin || !sameOrigin(request, publicOrigin) || (site && site !== 'same-origin')) {
    return json({ error: errors.sameOriginRoboAPI }, 403);
  }
  if (!/^application\/json\s*(?:;|$)/i.test(headers.get('content-type') || '') || headers.has('content-encoding')) {
    return json({ error: errors.jsonRequired }, 415);
  }
  if (inFlight >= 16) return unavailable(errors);
  const withTimeout = (milliseconds) => {
    const timeout = AbortSignal.timeout(milliseconds);
    return request.signal instanceof AbortSignal ? AbortSignal.any([request.signal, timeout]) : timeout;
  };
  inFlight++;
  try {
    if (!await authorized(request, env, new URL(publicOrigin).host)) return json({ error: errors.auth }, 401);
    if (!isDemoPIN(env?.PLAYGROUND_DEMO_PIN) || !env.PLAYGROUND_DEMO_API_CONFIG) return unavailable(errors);
    const config = normalizeDemoAPIConfig(JSON.parse(env.PLAYGROUND_DEMO_API_CONFIG));
    let pin;
    try {
      const value = JSON.parse(await readText(request, 128, withTimeout(3000)));
      if (!isDemoPIN(value?.pin) || Object.keys(value).length !== 1) return json({ error: errors.demoInvalid }, 400);
      pin = value.pin;
    } catch (error) {
      if (error instanceof SizeLimit) return json({ error: errors.demoTooLarge }, 413);
      if (error.name === 'TimeoutError') return json({ error: errors.demoTimeout }, 408);
      return json({ error: errors.demoInvalid }, 400);
    }
    const retry = await reserveDemoAttempt(demoStore, clientId, withTimeout(6500));
    if (retry) return json({ error: errors.attemptsTooMany }, 429, { 'Retry-After': String(retry) });
    if (!timingSafeEqual(Buffer.from(pin), Buffer.from(env.PLAYGROUND_DEMO_PIN))) return json({ error: errors.pinInvalid }, 401);
    return json(config);
  } catch {
    return unavailable(errors);
  } finally {
    inFlight--;
  }
}
