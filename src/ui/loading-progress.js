import { motion } from './lite-motion.js';

const active = new WeakMap();

export function loadingProgressMarkup(label) {
  return `<div class="loading-progress" role="progressbar" aria-label="${label}" aria-valuenow="0">
    <svg viewBox="0 0 64 64" fill="none" aria-hidden="true">
      <circle cx="32" cy="32" r="29"/>
      <circle cx="32" cy="32" r="29" pathLength="100" stroke-dasharray="100" stroke-linecap="round"/>
    </svg>
    <span aria-hidden="true">0</span><small aria-hidden="true">%</small>
  </div>`;
}

function draw(bar, value) {
  const digits = bar.querySelector('span');
  const text = String(Math.floor(value));
  if (digits.textContent !== text) digits.textContent = text;
  bar.style.setProperty('--remaining', 100 - value);
}

export function resetLoadingProgress(bar, label) {
  bar.setAttribute('aria-label', label);
  bar.removeAttribute('aria-valuetext');
  delete bar.dataset.loaded;
  delete bar.dataset.total;
  bar.ariaValueNow = '0';
  draw(bar, 0);
  if (active.has(bar)) startLoadingProgress(bar);
}

export function stopLoadingProgress(bar) {
  const state = active.get(bar);
  if (!state) return;
  cancelAnimationFrame(state.frame);
  active.delete(bar);
}

// Keep pre-reveal reports as targets so even a nearly cached load starts visibly at zero.
export function startLoadingProgress(bar) {
  stopLoadingProgress(bar);
  active.set(bar, { value: 0, frame: 0, start: document.timeline.currentTime + 45 });
  advance(bar, Number(bar.ariaValueNow));
}

export function setLoadingProgress(bar, percent, onSample) {
  const target = Math.min(100, Math.floor(percent));
  if (!(target > Number(bar.ariaValueNow))) return;
  bar.ariaValueNow = String(target);
  advance(bar, target, onSample);
}

function advance(bar, target, onSample) {
  const state = active.get(bar);
  if (!state || target <= state.value) return;
  if (motion.reduced()) {
    cancelAnimationFrame(state.frame);
    state.frame = 0;
    state.value = target;
    draw(bar, target);
    onSample?.(target);
    return;
  }
  // Retarget from the last painted sample. Large jumps speed up within the same time budget.
  const now = document.timeline.currentTime;
  const from = state.value;
  const start = state.frame ? state.last : Math.max(state.start, now);
  const duration = Math.min(motion.loadingFinish, 75 + (target - from) * 5);
  cancelAnimationFrame(state.frame);
  function tick(time) {
    const t = Math.min(1, Math.max(0, (time - start) / duration));
    state.value = t === 1 ? target : from + (target - from) * t * (1.5 - 0.5 * t);
    state.last = Math.max(start, time);
    draw(bar, state.value);
    state.frame = t < 1 ? requestAnimationFrame(tick) : 0;
    onSample?.(state.value);
  }
  state.last = start;
  state.frame = requestAnimationFrame(tick);
}
