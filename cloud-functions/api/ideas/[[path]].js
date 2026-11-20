import { webcrypto } from 'node:crypto';
import { ideasRequest } from '../../../resources/ideas/service.mjs';

globalThis.crypto ??= webcrypto;

export function onRequest(context) {
  return ideasRequest(context);
}
