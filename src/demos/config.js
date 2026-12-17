import { locale, msg } from '../locales/index.js';
import { saveDemoAPI } from '../authoring/api-config.js';
import { normalizeDemoAPIConfig } from './config-format.js';

export { isDemoPIN } from './config-format.js';

export async function redeemDemoAPI(pin, notify) {
  let message;
  try {
    const response = await fetch('/api/demo-config', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      headers: { 'X-Playground-Language': locale, 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => {
      throw new Error(msg.demo.loadFailed);
    });
    if (response.status === 429) throw new Error(msg.demo.retryLater);
    const value = await response.json().catch(() => null);
    if (!response.ok) {
      const detail = typeof value?.error === 'string' && value.error.trim();
      throw new Error(detail || msg.demo.unavailable);
    }
    const config = normalizeDemoAPIConfig(value);
    try { saveDemoAPI(config); }
    catch { throw new Error(msg.demo.saveFailed); }
    message = msg.demo.saved;
  } catch (error) {
    message = error?.message || msg.demo.configureFailed;
  }
  notify(message);
}
