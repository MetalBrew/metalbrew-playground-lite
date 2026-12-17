import { webcrypto } from 'node:crypto';
import { getStore } from '@edgeone/pages-blob';
import { demoConfigRequest } from '../../resources/demos/config/service.mjs';
import { json } from '../../resources/edgeone/access.mjs';

globalThis.crypto ??= webcrypto;

let storage;
const demoStore = () => storage ??= getStore({ name: 'playground-demo-config', consistency: 'strong' });

export function onRequest({ request, env, clientIp }) {
  const host = request.headers.get('eo-pages-host');
  if (host && !/^[A-Za-z0-9.-]+$/.test(host)) return json({ error: '无效的 Playground 域名' }, 400);
  return demoConfigRequest({ request, env, publicOrigin: host ? `https://${host.toLowerCase()}` : undefined, clientId: clientIp, demoStore });
}
