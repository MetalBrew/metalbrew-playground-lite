import { icon } from './runtime.js';
import './loading-step.css';

export const stepIndicator = () => `<span class="step-indicator" aria-hidden="true">${icon('loading', 17)}${icon('check', 17)}</span>`;

export function updateLoadingStep(row, { done = false, current = false, active = current }) {
  row.classList.toggle('done', done);
  row.classList.toggle('active', active && !done);
  if (current) row.setAttribute('aria-current', 'step');
  else row.removeAttribute('aria-current');
}
