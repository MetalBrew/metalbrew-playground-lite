import { webcrypto } from 'node:crypto';
import { phoneRequest } from '../../../resources/edgeone/phone.mjs';

globalThis.crypto ??= webcrypto;

export function onRequest(context) {
  return phoneRequest(context);
}
