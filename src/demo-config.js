import { saveDemoAPI } from './api-config.js';
import { normalizeDemoAPIConfig } from './demo-config-format.js';

export { isDemoPIN } from './demo-config-format.js';

export async function redeemDemoAPI(pin) {
  let response;
  try {
    response = await fetch('/api/demo-config', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new Error('演示配置请求失败，请稍后重试');
  }
  const value = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 429) throw new Error('尝试次数过多，请稍后重试');
    throw new Error(typeof value?.error === 'string' ? value.error : '演示配置暂时不可用，请稍后重试');
  }
  saveDemoAPI(normalizeDemoAPIConfig(value));
}
