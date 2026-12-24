import { createHash, timingSafeEqual } from 'node:crypto';
import { limitWrites } from './limits.mjs';

const hash = (value) => createHash('sha256').update(value).digest();

export async function checkAdmin({ request, env, clientIp }, store, password) {
  const secret = env?.ADMIN_PASSWORD ?? process.env.ADMIN_PASSWORD;
  if (!secret) throw Object.assign(Error('ADMIN_PASSWORD is not configured'), { status: 503 });
  await limitWrites(store, request, {}, 'admin', clientIp);
  if (typeof password !== 'string' || !timingSafeEqual(hash(secret), hash(password))) {
    throw Object.assign(Error('Invalid password'), { status: 403 });
  }
}
