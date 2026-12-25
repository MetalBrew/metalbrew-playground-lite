import { canTeleop } from './device.js';
import { msg } from '../locales/index.js';
import { loadingStepRows, updateLoadingSteps } from './loading-step.js';
import { loadingProgress, loadingProgressMarkup } from './loading-progress.js';
import { motion } from './lite-motion.js';

const exits = new WeakMap();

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
  if (
    list.children.length !== steps.length ||
    steps.some(
      ({ id, label }, i) => list.children[i].dataset.step !== id || list.children[i].textContent !== label,
    )
  )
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
