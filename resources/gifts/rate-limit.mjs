import { createHash, randomUUID } from 'node:crypto';
import { isIP } from 'node:net';

const sourceLimit = 5,
  sourcePeriod = 15 * 60_000;
const totalLimit = 30,
  totalPeriod = 30 * 60_000;
const attemptRoot = 'attempts/';
const listOptions = { paginate: false, consistency: 'strong' };
let local, lastCleanup;

function sourceNetwork(ip) {
  const version = isIP(ip || '');
  if (version === 4) return ip;
  if (version !== 6 || ip.includes('%')) return 'unknown';
  const address = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  const [head, tail] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups =
    tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  if (groups.slice(0, 5).every((group) => group === '0') && groups[5] === 'ffff') {
    return groups
      .slice(6)
      .flatMap((group) => {
        const number = Number.parseInt(group, 16);
        return [number >>> 8, number & 255];
      })
      .join('.');
  }
  return groups.slice(0, 4).join(':');
}

function retryAfter(end) {
  return Math.max(1, Math.ceil((end - Date.now()) / 1000));
}

async function clean(store, window) {
  if (lastCleanup === window) return;
  lastCleanup = window;
  try {
    const { blobs } = await store.list({ ...listOptions, prefix: attemptRoot, limit: 64 });
    await Promise.allSettled(
      blobs.filter(({ key }) => Number(key.split('/')[1]) < window - 1).map(({ key }) => store.delete(key)),
    );
  } catch {
    if (lastCleanup === window) lastCleanup = undefined;
  }
}

export async function reserveAttempt(store, clientId, signal) {
  const now = Date.now();
  const sourceWindow = Math.floor(now / sourcePeriod),
    totalWindow = Math.floor(now / totalPeriod);
  const sourceEnd = (sourceWindow + 1) * sourcePeriod,
    totalEnd = (totalWindow + 1) * totalPeriod;
  const source = createHash('sha256').update(sourceNetwork(clientId)).digest('hex');
  if (local?.window !== sourceWindow)
    local = { window: sourceWindow, totalExhausted: false, exhaustedSources: new Set() };
  const state = local;
  if (state.totalExhausted) return retryAfter(totalEnd);
  if (state.exhaustedSources.has(source)) return retryAfter(sourceEnd);

  signal.throwIfAborted();
  const prefix = `${attemptRoot}${totalWindow}/`,
    sourcePrefix = `${prefix}${sourceWindow}/${source}/`;
  const read = async () => {
    signal.throwIfAborted();
    const { blobs } = await store.list({ ...listOptions, prefix, limit: totalLimit + 1 });
    signal.throwIfAborted();
    return blobs;
  };
  function retryIfExhausted(blobs, pending) {
    if (blobs.length + pending > totalLimit) {
      state.totalExhausted = true;
      return retryAfter(totalEnd);
    }
    if (blobs.filter(({ key }) => key.startsWith(sourcePrefix)).length + pending > sourceLimit) {
      state.exhaustedSources.add(source);
      return retryAfter(sourceEnd);
    }
    return 0;
  }

  const before = await read();
  const blocked = retryIfExhausted(before, 1);
  if (blocked) return blocked;
  const key = sourcePrefix + randomUUID();
  await store.set(key, '1', { cacheControl: 'no-store' });
  const after = await read();
  const retry = retryIfExhausted(after, 0);
  if (retry) return retry;
  if (!after.some((blob) => blob.key === key)) throw new Error('无法确认礼物码限速记录');
  await clean(store, totalWindow);
  signal.throwIfAborted();
  return 0;
}
