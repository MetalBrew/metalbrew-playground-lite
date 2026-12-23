import { webcrypto } from 'node:crypto';
import { getStore } from '@edgeone/pages-blob';
import { workshopRequest } from '../../../resources/workshop/service.mjs';

globalThis.crypto ??= webcrypto;

let storage;
export function onRequest(context) {
  storage ??= getStore({ name: 'metalbrew-workshop', consistency: 'strong' });
  return workshopRequest(context, storage);
}
