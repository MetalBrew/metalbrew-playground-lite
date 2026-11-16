import { phoneRequest } from '../../../resources/edgeone/phone.mjs';

export function onRequest(context) {
  return phoneRequest(context);
}
