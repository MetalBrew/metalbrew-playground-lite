import { webcrypto } from 'node:crypto';
import { ideasRequest } from '../../../resources/ideas/service.mjs';

globalThis.crypto ??= webcrypto;

export async function onRequest(context) {
  const response = await ideasRequest(context);
  const headers = new Headers(response.headers);
  headers.set('X-Ideas-Version', '3');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
