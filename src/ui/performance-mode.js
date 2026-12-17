import { harmony, mobileDevice } from './device.js';

const key = 'metalbrew.performanceMode';
const listeners = new Set();
export let performanceMode = mobileDevice || harmony;
try {
  const saved = localStorage.getItem(key);
  if (saved === 'true' || saved === 'false') performanceMode = saved === 'true';
} catch {}

export function setPerformanceMode(enabled) {
  if (performanceMode === enabled) return;
  performanceMode = enabled;
  try { localStorage.setItem(key, String(enabled)); } catch {}
  for (const listener of listeners) listener(enabled);
}

export function observePerformanceMode(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
