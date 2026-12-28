import { canTeleop } from './device.js';
import { msg } from '../locales/index.js';
import {
  loadingProgressMarkup,
  resetLoadingProgress,
  setLoadingProgress,
  startLoadingProgress,
  stopLoadingProgress,
} from './loading-progress.js';
import { loadingStepRows, updateLoadingSteps } from './loading-step.js';
import { motion } from './lite-motion.js';

const pending = new WeakMap();

export function loadingPlan(entry, { workspace, stage, teleop, observer, workerStarted }) {
  const t = msg.loading;
  const steps = [];
  const add = (id, label = t[id]) => steps.push({ id, label, resources: [] });
  if (workspace) add('workspace');
  if (stage) add('stage', t.renderer);
  if (teleop) add('teleop');
  add('scene', t.interface);
  if (entry.preview) add('model');
  if (entry.lab === 'video') {
    add('simulation', t.motion);
    add('video');
  } else {
    if (entry.studio || !observer || !workerStarted) add('worker', entry.studio ? t.generator : t.worker);
    add('simulation');
    if (observer ? entry.teleop : canTeleop(entry)) add('ik', t.keyik);
    if (entry.engines?.includes('Jolt')) add('particles');
    else if (observer && entry.config.resources?.length) add('resources');
  }
  add('ready', t.firstFrame);
  return steps;
}

export function createLoadingScreen() {
  const screen = document.createElement('div');
  screen.id = 'loading-screen';
  screen.className = 'loading-screen';
  screen.setAttribute('aria-hidden', 'true');
  screen.innerHTML = `${loadingProgressMarkup(msg.loading.progress)}<div class="loading-steps" aria-hidden="true"><ol></ol></div><span class="loading-status" role="status" aria-live="polite">${msg.loading.preparing}</span>`;
  return screen;
}

export function setLoadingPlan(screen, steps, label = msg.loading.progress) {
  resetLoadingProgress(screen.querySelector('.loading-progress'), label);
  const list = screen.querySelector('ol');
  if (
    list.children.length !== steps.length ||
    steps.some(({ id, label }, i) => {
      const row = list.children[i];
      return row.dataset.step !== id || row.lastElementChild.textContent !== label;
    })
  )
    list.innerHTML = loadingStepRows(steps);
  showLoadingSteps(screen, Array(steps.length).fill(false));
}

export function showLoadingSteps(screen, done) {
  const list = screen.querySelector('ol');
  const current = updateLoadingSteps(list.children, done);
  const last = done.length - 1;
  // Keep a row on either side of the active step, including at the ends of the list.
  const center = Math.max(1, Math.min(last - 1, current < 0 ? last : current));
  list.style.setProperty('--offset', 2 - center);
}

export function setLoadingScreenVisible(screen, visible) {
  if (visible && (screen.classList.contains('visible') || pending.has(screen))) return;
  pending.get(screen)?.();
  pending.delete(screen);
  const bar = screen.querySelector('.loading-progress');
  stopLoadingProgress(bar);
  screen.classList.remove('is-completing', 'visible');
  screen.setAttribute('aria-hidden', 'true');
  if (!visible) return;
  // Allow the preview and the workspace to appear without flashing a counter.
  const timer = setTimeout(() => {
    pending.delete(screen);
    screen.classList.add('visible');
    startLoadingProgress(bar);
    screen.setAttribute('aria-hidden', 'false');
  }, motion.loadingThreshold);
  pending.set(screen, () => clearTimeout(timer));
}

export function finishLoadingScreen(screen, onExit) {
  const clear = () => {
    setLoadingScreenVisible(screen, false);
    onExit();
  };
  if (!screen.classList.contains('visible')) return clear();
  const bar = screen.querySelector('.loading-progress');
  showLoadingSteps(screen, Array(screen.querySelector('ol').childElementCount).fill(true));
  if (motion.reduced()) {
    setLoadingProgress(bar, 100);
    return clear();
  }

  // Hold the backdrop while the displayed value catches up with the first frame.
  const animations = [];
  function fade(node, frames) {
    const animation = node.animate(frames, {
      duration: motion.loadingFade,
      fill: 'both',
      easing: 'cubic-bezier(.4,0,.3,1)',
    });
    animation.pause();
    animations.push(animation);
    return animation;
  }
  if (document.body.classList.contains('is-loading')) {
    const view = document.getElementById('scene-view');
    const preview = document.getElementById('scene-preview');
    fade(view, { filter: [getComputedStyle(view).filter, 'none'] });
    if (preview.classList.contains('visible'))
      fade(preview, { opacity: [getComputedStyle(preview).opacity, 0] });
    document.body.classList.add('is-finishing-load');
  }
  screen.classList.replace('visible', 'is-completing');
  // Transform composes with the entry scale, even when the scene finishes during entry.
  const exit = fade(bar, { transform: ['scale(1)', 'scale(.82)'], opacity: [1, 0] });
  fade(screen.querySelector('.loading-steps'), { translate: ['0 0', '0 -10px'], opacity: [1, 0] });
  exit.onfinish = clear;
  // Couple the first quarter of the exit to the last few numbers. Compositor animations
  // must not finish before a busy main thread gets to draw 100%.
  let overlapStart;
  setLoadingProgress(bar, 100, (value) => {
    if (value < 92) return;
    const now = document.timeline.currentTime;
    overlapStart ??= now;
    const elapsed = Math.min(now - overlapStart, motion.loadingFade / 4);
    for (const animation of animations) {
      animation.currentTime = elapsed;
      if (value === 100) animation.play();
    }
  });
  pending.set(screen, () => {
    exit.onfinish = null;
    for (const animation of animations) animation.cancel();
  });
}
