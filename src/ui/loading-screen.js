import { msg } from '../locales/index.js';
import { loadingStepRows, updateLoadingSteps } from './loading-step.js';
import { loadingProgress, loadingProgressMarkup } from './loading-progress.js';
import { motion } from './lite-motion.js';

const exits = new WeakMap();

export const workspaceStep = { id: 'workspace', label: msg.loading.workspace, resources: [] };
export const stageStep = { id: 'stage', label: msg.loading.renderer, resources: [] };

export function createLoadingScreen() {
  const screen = document.createElement('div');
  screen.id = 'loading-screen';
  screen.className = 'loading-screen';
  screen.setAttribute('aria-hidden', 'true');
  screen.innerHTML = `${loadingProgressMarkup(msg.loading.progress)}<h1>${msg.loading.preparing}</h1><div class="loading-steps"><ol></ol></div><span class="loading-status" role="status" aria-live="polite"></span>`;
  return screen;
}

export function setLoadingScreenVisible(screen, visible) {
  exits.get(screen)?.animation?.cancel();
  exits.delete(screen);
  screen.classList.remove('is-completing');
  screen.classList.toggle('visible', visible);
  screen.setAttribute('aria-hidden', String(!visible));
  if (!visible) {
    const progress = loadingProgress(screen.querySelector('.loading-progress'));
    progress.reset(progress.target);
  }
}

export function finishLoadingScreen(screen, onExit) {
  const exit = { animation: null };
  exits.set(screen, exit);
  const clear = () => {
    if (exits.get(screen) !== exit) return;
    setLoadingScreenVisible(screen, false);
    onExit();
  };
  loadingProgress(screen.querySelector('.loading-progress')).finish(() => {
    if (exits.get(screen) !== exit) return;
    if (motion.reduced()) {
      clear();
      return;
    }
    const opacity = getComputedStyle(screen).opacity;
    screen.classList.add('is-completing');
    screen.classList.remove('visible');
    exit.animation = screen.animate(
      [
        { opacity, translate: '0 0' },
        { opacity: 0, translate: '0 -12px' },
      ],
      { ...motion.loadingExit, fill: 'backwards' },
    );
    exit.animation.onfinish = clear;
  });
}

export function setLoadingSteps(screen, steps) {
  const list = screen.querySelector('ol');
  list.style.transform = '';
  list.innerHTML = loadingStepRows(steps);
  updateLoadingSteps(
    list.children,
    steps.map(({ value }) => value === 1),
    { allPending: true },
  );
}

export function showLoadingPhase(screen, steps) {
  const bar = screen.querySelector('.loading-progress');
  loadingProgress(bar).reset();
  const status = steps.find(({ value }) => value !== 1)?.label || '';
  bar.setAttribute('aria-valuetext', status);
  delete bar.dataset.loaded;
  delete bar.dataset.total;
  screen.querySelector('.loading-status').textContent = status;
  setLoadingSteps(screen, steps);
  setLoadingScreenVisible(screen, true);
}
