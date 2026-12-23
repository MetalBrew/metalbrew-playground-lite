import { webcrypto } from 'node:crypto';
import { getStore } from '@edgeone/pages-blob';
import { giftRequest } from '../../resources/gifts/service.mjs';

globalThis.crypto ??= webcrypto;

let storage;
export function onRequest(context) {
  storage ??= getStore({ name: 'playground-gifts', consistency: 'strong' });
  return giftRequest(context, storage);
}
