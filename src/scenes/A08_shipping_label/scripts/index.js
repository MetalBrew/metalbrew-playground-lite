import { msg } from './messages.js';
import { setStatusText } from '@lite/shared/status-panel.js';

export const demoIntro = msg.labels.demo;

export const demoPanel = true;

export function observe(status, { detail }) {
  if (!status.shipping) return;
  const { active, code } = status.shipping;
  const state = detail.querySelector('[data-scanner-state]');
  const value = detail.querySelector('[data-scanner-value]');
  if (state) setStatusText(state, active ? msg.labels.scanning : msg.labels.ready);
  if (value) setStatusText(value, code || '—');
}
