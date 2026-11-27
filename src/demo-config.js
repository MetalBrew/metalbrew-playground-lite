import { saveDemoAPI } from './api-config.js';
import { normalizeDemoAPIConfig } from './demo-config-format.js';

export { isDemoPIN } from './demo-config-format.js';

export async function redeemDemoAPI(pin, notify) {
  let message;
  try {
    const response = await fetch('/api/demo-config', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => {
      throw new Error('演示配置请求失败，请稍后重试');
    });
    const value = await response.json().catch(() => null);
    if (!response.ok) {
      if (response.status === 429) throw new Error('尝试次数过多，请稍后重试');
      const detail = typeof value?.error === 'string' && value.error.trim();
      throw new Error(detail || '演示配置暂时不可用，请稍后重试');
    }
    const config = normalizeDemoAPIConfig(value);
    try { saveDemoAPI(config); }
    catch { throw new Error('未能将演示 API 配置保存到浏览器'); }
    message = '演示 API 配置已保存';
  } catch (error) {
    message = error?.message || '演示配置失败，请稍后重试';
  }
  notify(message);
}
