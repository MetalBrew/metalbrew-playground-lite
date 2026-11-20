import share from './share.json' with { type: 'json' };
import { shareOrigin } from './share-origin.mjs';

const encoder = new TextEncoder();
const accessCookie = 'mbpg-ideas-share';
const identityCookie = 'mbpg-ideas-user';
export const sessionLifetime = 180 * 86400;
const blockedAgents = /bot\b|crawler|spider|slurp|headless|selenium|playwright|puppeteer|curl|wget|python|scrapy|facebookexternalhit|preview|GPTBot|ChatGPT-User|Claude|Perplexity|GoogleOther|Bytespider/i;
export const privateHeaders = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow, noarchive, nosnippet, noimageindex', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'Vary': 'Cookie, User-Agent' };
export const isIdeasPath = (path) => /^\/(ideas(?:\/|$)|api\/ideas(?:\/|$)|assets\/ideas-)/.test(path);
export function publicURL(request) {
  const url = new URL(request.url);
  const host = request.headers.get('eo-pages-host');
  if (host && /^[a-z0-9.:-]+$/i.test(host)) url.host = host;
  if (host) url.protocol = 'https:';
  return url;
}
export const responseJSON = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { ...privateHeaders, 'Content-Type': 'application/json; charset=utf-8', ...headers } });
export async function validShare(value) {
  if (!/^[a-f0-9]{64}$/.test(value || '')) return false;
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
  const hash = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return hash.split('').reduce((difference, c, i) => difference | (c.charCodeAt(0) ^ share.hash.charCodeAt(i)), 0) === 0;
}
function cookie(request, key) {
  return request.headers.get('cookie')?.split(';').map((p) => p.trim()).find((p) => p.startsWith(key + '='))?.slice(key.length + 1) || '';
}
function makeCookie(key, value, request) {
  const secure = publicURL(request).protocol === 'https:' ? '; Secure' : '';
  return `${key}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${sessionLifetime}${secure}`;
}
export function shareLink(request) {
  const current = publicURL(request);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(current.hostname);
  const url = new URL('/ideas/', local ? current : shareOrigin);
  url.searchParams.set('share', cookie(request, accessCookie));
  return url.href;
}
export const hasShareAccess = (request) => validShare(cookie(request, accessCookie));
export function botRequest(request) {
  const ua = request.headers.get('user-agent') || '';
  return !ua || blockedAgents.test(ua);
}
export const sessionCookie = (id, request) => makeCookie(identityCookie, id, request);
export async function readSession(request, store) {
  const key = cookie(request, identityCookie);
  if (!/^[a-f0-9]{64}$/.test(key)) return { id: '', name: '' };
  const value = await store.get(`sessions/${key}`, { type: 'json', consistency: 'strong' });
  return value?.exp > Date.now() ? { ...value, key } : { id: '', name: '' };
}
export async function ideasGate(request) {
  if (botRequest(request)) return responseJSON({ error: '此页面不向自动化访问开放' }, 403);
  const url = publicURL(request);
  if (url.searchParams.has('share')) {
    const token = url.searchParams.get('share');
    if (!/^\/ideas\/?$/.test(url.pathname) || request.method !== 'GET' || !await validShare(token)) return responseJSON({ error: '分享链接无效' }, 404);
    url.searchParams.delete('share');
    url.pathname = '/ideas/';
    return new Response(null, { status: 303, headers: { ...privateHeaders, Location: url.href, 'Set-Cookie': makeCookie(accessCookie, token, request) } });
  }
  if (!await hasShareAccess(request)) return responseJSON({ error: '请使用分享链接打开' }, 404);
  return null;
}
