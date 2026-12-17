import { webcrypto } from 'node:crypto';
import { json } from '../../../resources/edgeone/access.mjs';
import { roboapiRequest } from '../../../resources/scenes/D02_roboapi/gateway.mjs';

globalThis.crypto ??= webcrypto;

export function onRequest({ request, env }) {
  const host = request.headers.get('eo-pages-host');
  if (host && !/^[A-Za-z0-9.-]+$/.test(host)) return json({ error: '无效的 Playground 域名' }, 400);
  const clientId = request.headers.get('eo-connecting-ip');
  return roboapiRequest({ request, env, publicOrigin: host ? `https://${host.toLowerCase()}` : undefined, clientId });
}
