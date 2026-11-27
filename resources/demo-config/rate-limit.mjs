import { createHash } from 'node:crypto';
import { isIP } from 'node:net';

const reserveAttempt = `
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)

local function nextTime(key, interval, burst)
  local previous = tonumber(redis.call('GET', key)) or now
  local next = math.max(previous, now) + interval
  return next, math.max(0, next - now - interval * burst)
end

local source, sourceWait = nextTime(KEYS[1], 180000, 5)
local global, globalWait = nextTime(KEYS[2], 60000, 30)
local wait = math.max(sourceWait, globalWait)
if wait > 0 then return math.ceil(wait / 1000) end

redis.call('SET', KEYS[1], source, 'PX', source - now)
redis.call('SET', KEYS[2], global, 'PX', global - now)
return 0
`;

function sourceNetwork(ip) {
  const version = isIP(ip || '');
  if (version === 4) return ip;
  if (version !== 6 || ip.includes('%')) return 'unknown';
  const address = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  const [head, tail] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  if (groups.slice(0, 5).every((group) => group === '0') && groups[5] === 'ffff') {
    return groups.slice(6).flatMap((group) => {
      const number = Number.parseInt(group, 16);
      return [number >>> 8, number & 255];
    }).join('.');
  }
  return groups.slice(0, 4).join(':');
}

export async function reserveDemoAttempt(env, clientId, signal) {
  const url = new URL(env.PLAYGROUND_DEMO_REDIS_URL);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/' || !env.PLAYGROUND_DEMO_REDIS_TOKEN) {
    throw new Error('无效的演示配置限速服务');
  }
  const source = createHash('sha256').update(sourceNetwork(clientId)).digest('hex');
  const response = await fetch(url, {
    method: 'POST', redirect: 'error', cache: 'no-store', signal,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.PLAYGROUND_DEMO_REDIS_TOKEN}` },
    body: JSON.stringify(['EVAL', reserveAttempt, 2, `{playground-demo-config}:source:${source}`, '{playground-demo-config}:global']),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('演示配置限速不可用');
  }
  const { result } = await response.json();
  if (!Number.isSafeInteger(result) || result < 0) throw new Error('无效的演示配置限速结果');
  return result;
}
