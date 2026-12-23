import { webcrypto } from 'node:crypto';
import { robotSignal } from '../../../resources/edgeone/sim2real.mjs';

globalThis.crypto ??= webcrypto;

export function onRequest(context) {
  return robotSignal({ ...context, clientId: context.clientIp });
}
