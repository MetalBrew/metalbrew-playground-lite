import { phoneRequest } from '../../../resources/edgeone/phone.mjs';

export default function onRequest(context) {
  return phoneRequest(context);
}
