import { stepIndicator, updateLoadingStep } from './loading-step.js';

export const workspaceStep = { id: 'workspace', label: 'Playground 工作区', resources: [] };
export const stageStep = { id: 'stage', label: '3D 渲染环境', resources: [] };

export function createLoadingScreen() {
  const screen = document.createElement('div');
  screen.id = 'loading-screen';
  screen.className = 'loading-screen';
  screen.setAttribute('aria-hidden', 'true');
  screen.innerHTML = '<div class="loading-progress" role="progressbar" aria-label="场景准备进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span class="loading-percent">0%</span></div><h1>正在准备场景…</h1><div class="loading-steps"><ol></ol></div><span class="loading-status" role="status" aria-live="polite"></span>';
  return screen;
}

export function setLoadingScreenVisible(screen, visible) {
  screen.classList.toggle('visible', visible);
  screen.setAttribute('aria-hidden', String(!visible));
}

export function setLoadingSteps(screen, steps) {
  const list = screen.querySelector('ol');
  list.style.transform = '';
  list.innerHTML = steps.map(({ id, label }) => `<li data-step="${id}" >${stepIndicator()}<span>${label}</span></li>`).join('');
  const current = steps.findIndex(({ value }) => value !== 1);
  steps.forEach(({ value }, i) => updateLoadingStep(list.children[i], { done: value === 1, current: i === current, active: value !== 1 }));
}

export function showLoadingPhase(screen, steps) {
  const bar = screen.querySelector('.loading-progress');
  bar.setAttribute('aria-valuenow', '0');
  const status = steps.find(({ value }) => value !== 1)?.label || '';
  bar.setAttribute('aria-valuetext', status);
  delete bar.dataset.loaded;
  delete bar.dataset.total;
  screen.querySelector('.loading-percent').textContent = '0%';
  screen.querySelector('.loading-status').textContent = status;
  setLoadingSteps(screen, steps);
  setLoadingScreenVisible(screen, true);
}
