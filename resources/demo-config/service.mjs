import { timingSafeEqual } from 'node:crypto';
import { authorized, json, sameOrigin } from '../edgeone/access.mjs';
import { readText, SizeLimit } from '../edgeone/http-body.mjs';
import { isDemoPIN, normalizeDemoAPIConfig } from '../../src/demo-config-format.js';
import { reserveDemoAttempt } from './rate-limit.mjs';

export const demoConfigPath = '/api/demo-config';
const unavailable = () => json({ error: '演示配置暂时不可用，请稍后重试' }, 503, { 'Retry-After': '5' });
let inFlight = 0;

export async function demoConfigRequest({ request, env, publicOrigin = new URL(request.url).origin, clientId, demoStore }) {
  const url = new URL(request.url), { headers, method } = request;
  if (url.pathname !== demoConfigPath || url.search) return json({ error: '无效的请求地址' }, 404);
  if (method !== 'POST') return json({ error: '请求方法不受支持' }, 405, { Allow: 'POST' });
  const site = headers.get('sec-fetch-site');
  if (headers.get('origin') !== publicOrigin || !sameOrigin(request, publicOrigin) || (site && site !== 'same-origin')) {
    return json({ error: '只允许从 Playground 同源调用' }, 403);
  }
  if (!/^application\/json\s*(?:;|$)/i.test(headers.get('content-type') || '') || headers.has('content-encoding')) {
    return json({ error: '请求需要 JSON' }, 415);
  }
  if (inFlight >= 16) return unavailable();
  const withTimeout = (milliseconds) => {
    const timeout = AbortSignal.timeout(milliseconds);
    return request.signal instanceof AbortSignal ? AbortSignal.any([request.signal, timeout]) : timeout;
  };
  inFlight++;
  try {
    if (!await authorized(request, env, new URL(publicOrigin).host)) return json({ error: '请先输入访问密码' }, 401);
    if (!isDemoPIN(env?.PLAYGROUND_DEMO_PIN) || !env.PLAYGROUND_DEMO_API_CONFIG) return unavailable();
    const config = normalizeDemoAPIConfig(JSON.parse(env.PLAYGROUND_DEMO_API_CONFIG));
    let pin;
    try {
      if (!request.body?.getReader) return json({ error: '无效的演示配置请求' }, 400);
      const value = JSON.parse(await readText(request, 128, withTimeout(3000)));
      if (!isDemoPIN(value?.pin) || Object.keys(value).length !== 1) return json({ error: '无效的演示配置请求' }, 400);
      pin = value.pin;
    } catch (error) {
      if (error instanceof SizeLimit) return json({ error: '演示配置请求过大' }, 413);
      if (error.name === 'TimeoutError') return json({ error: '演示配置请求超时' }, 408);
      return json({ error: '无效的演示配置请求' }, 400);
    }
    const retry = await reserveDemoAttempt(demoStore, clientId, withTimeout(6500));
    if (retry) return json({ error: '尝试次数过多，请稍后重试' }, 429, { 'Retry-After': String(retry) });
    if (!timingSafeEqual(Buffer.from(pin), Buffer.from(env.PLAYGROUND_DEMO_PIN))) return json({ error: 'PIN 不正确' }, 401);
    return json(config);
  } catch {
    return unavailable();
  } finally {
    inFlight--;
  }
}
