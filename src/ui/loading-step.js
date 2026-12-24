import { icon } from './lite-icons.js';
import './loading-step.css';

const stepIndicator = () =>
  `<span class="step-indicator" aria-hidden="true">${icon('loading', 17)}${icon('check', 17)}</span>`;

export const loadingStepContent = (label, extra = '') => `${stepIndicator()}<span>${label}</span>${extra}`;

export function loadingStepRows(steps) {
  return steps
    .map(
      ({ id, label, extra }) =>
        `<li${id === undefined ? '' : ` data-step="${id}"`}>${loadingStepContent(label, extra)}</li>`,
    )
    .join('');
}

export function updateLoadingSteps(rows, done, { allPending = false } = {}) {
  const current = done.indexOf(false);
  for (let i = 0; i < rows.length; i++) {
    updateLoadingStep(rows[i], {
      done: done[i],
      current: i === current,
      active: allPending || i === current,
    });
  }
  return current;
}

export function updateLoadingStep(row, { done = false, current = false, active = current }) {
  row.classList.toggle('done', done);
  row.classList.toggle('active', active && !done);
  if (current && !row.hasAttribute('aria-current')) row.setAttribute('aria-current', 'step');
  else if (!current && row.hasAttribute('aria-current')) row.removeAttribute('aria-current');
}
