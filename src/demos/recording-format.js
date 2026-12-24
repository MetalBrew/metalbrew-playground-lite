import { msg } from '../locales/index.js';

export const vector = (value, length) =>
  (Array.isArray(value) || ArrayBuffer.isView(value)) &&
  value.length === length &&
  value.every(Number.isFinite);
export const assetVersion = (value) => typeof value === 'string' && /^[a-f0-9]{16}$/.test(value);
export const validation = { vector, assetVersion, msg };
