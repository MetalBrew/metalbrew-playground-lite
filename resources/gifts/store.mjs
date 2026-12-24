import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } from 'node:crypto';

const options = { cacheControl: 'no-store' };

// Serialize contenders in this isolate before acquiring the shared Blob marker.
const pending = new Map();
async function exclusive(store, id, run) {
  const previous = pending.get(id) ?? Promise.resolve();
  const next = previous.then(() => withMarker(store, id, run));
  const tail = next.catch(() => {});
  pending.set(id, tail);
  try {
    return await next;
  } finally {
    if (pending.get(id) === tail) pending.delete(id);
  }
}

async function withMarker(store, id, run) {
  const prefix = 'locks/' + id + '/';
  const now = Date.now(),
    marker = prefix + now + '-' + randomUUID();
  await store.set(marker, '1', options);
  try {
    const { blobs } = await store.list({ prefix, consistency: 'strong' });
    const expired = blobs.filter(({ key }) => Number(key.slice(prefix.length).split('-')[0]) < now - 90_000);
    await Promise.all(expired.map(({ key }) => store.delete(key)));
    if (blobs.length === expired.length + 1 && blobs.some(({ key }) => key === marker)) return await run();
  } finally {
    await store.delete(marker).catch(() => {});
  }
  throw Object.assign(Error('Busy'), { status: 409 });
}

export function giftStore(store, secret) {
  if (!/^[a-f0-9]{64}$/i.test(secret ?? '')) throw Error('Missing gift storage key');
  const key = Buffer.from(secret, 'hex');
  const address = (code) => createHmac('sha256', key).update(code).digest('hex');
  async function read(path) {
    const data = await store.get(path, { consistency: 'strong' });
    if (data == null) return null;
    const bytes = Buffer.from(data, 'base64');
    const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
    cipher.setAAD(Buffer.from(path));
    cipher.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString());
  }
  async function write(path, value) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(path));
    const data = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
    await store.set(path, Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64'), options);
  }
  return {
    get(code) {
      return read('codes/' + address(code));
    },
    async list() {
      const { blobs } = await store.list({ prefix: 'codes/' });
      const records = [];
      for (let i = 0; i < blobs.length; i += 12) {
        records.push(...(await Promise.all(blobs.slice(i, i + 12).map(({ key }) => read(key)))));
      }
      return records.filter(Boolean).sort((a, b) => b.created - a.created);
    },
    async change(code, update) {
      const id = address(code),
        path = 'codes/' + id;
      return exclusive(store, id, async () => {
        const next = update(await read(path));
        if (next === null) await store.delete(path);
        else await write(path, next);
        return next;
      });
    },
  };
}
