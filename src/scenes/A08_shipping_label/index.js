import { msg } from '../../language.js';
export const intro = `<h1>${msg.labels.title}</h1>
<p>${msg.labels.description}</p>
<p>${msg.labels.hint}</p>
<h2>${msg.common.tryIt}</h2>
<ul><li>${msg.labels.cut}</li><li>${msg.labels.peel}</li><li>${msg.labels.scan}</li></ul>`;

export const demoIntro = msg.labels.demo;

export const panel = () => `<div class="observation"><span>${msg.labels.scanner}</span><strong data-scanner-state>${msg.labels.ready}</strong></div><div class="observation"><span>${msg.labels.lastScan}</span><strong data-scanner-value aria-live="polite">—</strong></div>`;
export const demoPanel = panel;

export function observe(status, { detail }) {
  if (!status.shipping) return;
  const { active, code } = status.shipping;
  const state = detail.querySelector('[data-scanner-state]');
  const value = detail.querySelector('[data-scanner-value]');
  const next = active ? msg.labels.scanning : msg.labels.ready;
  if (state && state.textContent !== next) state.textContent = next;
  if (value && value.textContent !== (code || '—')) value.textContent = code || '—';
}
