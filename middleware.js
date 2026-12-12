import { requestMessages } from './resources/edgeone/messages.mjs';
import { ideasGate, isIdeasPath, privateHeaders, hasShareAccess, botRequest } from './resources/ideas/access.mjs';
import { authorized, json, login, loginPage } from './resources/edgeone/access.mjs';

const robotDeviceSignal = /^\/api\/sim2real\/(register|poll|answer|close)$/;

export async function middleware({ request, next, env }) {
  const url = new URL(request.url);
  if (url.protocol !== 'https:') {
    url.protocol = 'https:';
    return Response.redirect(url, 308);
  }
  const sharedBootstrap = /^\/assets\/modulepreload-polyfill-[\w-]+\.js$/.test(url.pathname) && !botRequest(request) && await hasShareAccess(request);
  if (isIdeasPath(url.pathname) || sharedBootstrap) {
    const denied = await ideasGate(request, env);
    if (denied) return denied;
    const response = await next();
    const headers = new Headers(response.headers);
    for (const [key, value] of Object.entries(privateHeaders)) headers.set(key, value);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }
  if (env?.PLAYGROUND_PASSWORD && url.pathname === '/__access' && request.method === 'POST') return login(request, env);
  if (!robotDeviceSignal.test(url.pathname) && !await authorized(request, env)) {
    if (request.method === 'GET' && (url.pathname === '/__access' || request.headers.get('accept')?.includes('text/html'))) {
      return new Response(loginPage, { status: 401, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' } });
    }
    return json({ error: requestMessages(request).expired }, 401);
  }
  if (url.pathname === '/__access') return Response.redirect(new URL('/', url), 303);
  const response = await next();
  const headers = new Headers(response.headers);
  const versioned = /^[a-f0-9]{16}$/.test(url.searchParams.get('asset') || '') || /^\/(assets|encoded)\//.test(url.pathname);
  headers.set('Cache-Control', url.pathname.startsWith('/api/') ? 'no-store' : versioned ? 'private,max-age=31536000,immutable' : 'private,no-cache');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export const config = { matcher: ['/:path*'] };
