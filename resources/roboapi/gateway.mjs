import { authorized, json, sameOrigin } from '../edgeone/access.mjs';

export const roboapiPrefix = '/api/roboapi';
const upstream = 'https://api.pokebot.com/v1';
const routes = {
  GET: /^\/(?:models(?:\/[A-Za-z0-9._-]{1,128}\/schema)?|sessions\/[A-Za-z0-9_-]{1,128}(?:\/turns\/[1-9]\d{0,15})?)$/,
  POST: /^\/(?:sessions(?:\/[A-Za-z0-9_-]{1,128}\/close)?|chat\/completions)$/,
};
const requestLimit = 2 * 1024 * 1024, responseLimit = 4 * 1024 * 1024;
const clients = new Map();
let inFlight = 0;

class SizeLimit extends Error {}

async function readText(message, limit, signal) {
  if (Number(message.headers.get('content-length')) > limit) throw new SizeLimit();
  signal.throwIfAborted();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  if (typeof message.body?.getReader !== 'function') {
    const bytes = await message.arrayBuffer();
    signal.throwIfAborted();
    if (bytes.byteLength > limit) throw new SizeLimit();
    return decoder.decode(bytes);
  }
  const reader = message.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  let size = 0, text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > limit) throw new SizeLimit();
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) { cancel(); throw error; }
  finally { signal.removeEventListener('abort', cancel); reader.releaseLock(); }
}

export async function roboapiRequest({ request, env, publicOrigin = new URL(request.url).origin, clientId }, fetchUpstream = fetch) {
  const url = new URL(request.url), { method, headers } = request;
  const path = url.pathname.slice(roboapiPrefix.length);
  const site = headers.get('sec-fetch-site');
  if (headers.get('x-playground-roboapi') !== '1' || !sameOrigin(request, publicOrigin) || site && site !== 'same-origin') return json({ error: '只允许从 Playground 同源调用' }, 403);
  if (!await authorized(request, env, new URL(publicOrigin).host)) return json({ error: '请先输入访问密码' }, 401);
  if (!url.pathname.startsWith(`${roboapiPrefix}/`) || url.search || !Object.hasOwn(routes, method) || !routes[method].test(path)) return json({ error: '不支持的 RoboAPI 路由' }, 404);
  const authorization = headers.get('authorization') || '';
  if (!/^Bearer [!-~]{1,512}$/.test(authorization)) return json({ error: '缺少有效的 RoboAPI API Key' }, 401);
  if (method === 'POST' && !/^application\/json\s*(?:;|$)/i.test(headers.get('content-type') || '')) return json({ error: '请求需要 JSON' }, 415);

  const active = clientId ? clients.get(clientId) ?? 0 : 0;
  if (inFlight >= 12 || active >= 4) return json({ error: 'RoboAPI 转发暂时繁忙，请稍后重试' }, 503, { 'Retry-After': '1' });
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
        if (!data || typeof data !== 'object' || Array.isArray(data) || data.stream) return json({ error: '只支持非流式 JSON 对象' }, 400);
        body = JSON.stringify(data);
      } catch (error) {
        if (signal.aborted) throw error;
        if (error instanceof SizeLimit) return json({ error: 'RoboAPI 请求过大' }, 413);
        return json({ error: '无效的 RoboAPI 请求' }, 400);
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
    catch { return json({ error: 'RoboAPI 上游未返回 JSON' }, result.ok ? 502 : result.status, responseHeaders); }
    const redactJSON = (value) => {
      if (typeof value === 'string') return redact(value);
      if (Array.isArray(value)) return value.map(redactJSON);
      if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [redact(key), redactJSON(item)]));
      return value;
    };
    return json(redactJSON(data), result.status, responseHeaders);
  } catch {
    return signal.aborted ? json({ error: 'RoboAPI 请求已取消或上游超时' }, 504) : json({ error: 'RoboAPI 上游连接失败或响应过大' }, 502);
  } finally {
    inFlight--;
    if (clientId) {
      const remaining = clients.get(clientId) - 1;
      if (remaining) clients.set(clientId, remaining);
      else clients.delete(clientId);
    }
  }
}
