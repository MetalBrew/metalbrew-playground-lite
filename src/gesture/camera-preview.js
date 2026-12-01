import Camera from '@icon-park/svg/es/icons/Camera';
import { stepIndicator } from '../loading-step.js';
import { bindCameraMedia } from './camera-media.js';
import { gestureGlyph } from './graphics.js';
import './camera-preview.css';

const trackingSteps = [
  ['model', '手势估计模型', 42],
  ['environment', '准备运行环境', 20],
  ['ready', '就绪', 38],
];

export function cameraPreview({ label, retry = false, overlay = false, remote = false }) {
  const placeholder = `${gestureGlyph(Camera, 40)}<strong>需要相机及其权限</strong>`;
  const tracking = overlay || remote;
  const media = remote ? `<div class="gesture-remote-status">${gestureGlyph(Camera, 36)}<strong>${label}</strong></div>`
    : `<canvas data-camera-fill hidden aria-hidden="true"></canvas><video autoplay playsinline muted aria-label="${label}"></video><canvas data-camera-frame hidden aria-hidden="true"></canvas>`;
  return `<div class="gesture-preview${tracking ? ' gesture-tracking-preview' : ''}${remote ? ' gesture-remote-preview' : ''}" data-state="loading">
    <div class="gesture-preview-media">${media}${tracking ? '<canvas data-camera-overlay aria-hidden="true"></canvas>' : ''}</div>
    ${retry ? `<button type="button" class="gesture-preview-placeholder" data-gesture-start>${placeholder}</button>` : `<div class="gesture-preview-placeholder">${placeholder}</div>`}
    <div class="gesture-preview-loading">
      <strong role="progressbar" aria-label="正在准备相机"${tracking ? ' aria-valuenow="0"' : ''}>${tracking ? '0%' : '正在准备相机…'}</strong>
      ${tracking ? `<ol>${trackingSteps.map(([step, title]) => `<li data-camera-step="${step}">${stepIndicator()}${title}</li>`).join('')}</ol>` : ''}
      <svg aria-hidden="true"><rect pathLength="100"></rect></svg>
    </div>
  </div>`;
}

export function bindCameraPreview(frame) {
  const media = bindCameraMedia(frame.querySelector('.gesture-preview-media'));
  const loading = frame.querySelector('.gesture-preview-loading');
  const progress = loading.querySelector('[role=progressbar]');
  const placeholder = frame.querySelector('.gesture-preview-placeholder');
  const steps = [...loading.querySelectorAll('[data-camera-step]')];
  const completed = new Set();
  placeholder.inert = true;

  function renderProgress() {
    const pending = steps.find((step) => !completed.has(step.dataset.cameraStep));
    steps.forEach((step) => {
      step.classList.toggle('active', step === pending);
      step.classList.toggle('done', completed.has(step.dataset.cameraStep));
    });
    const value = trackingSteps.reduce((total, [step, , weight]) => total + (completed.has(step) ? weight : 0), 0);
    progress.textContent = `${value}%`;
    progress.setAttribute('aria-valuenow', String(value));
    loading.style.setProperty('--tracking-progress', value);
  }

  return {
    ...media,
    state(value, label = value === 'missing' ? '需要相机及其权限' : '正在准备相机') {
      frame.dataset.state = value;
      if (value !== 'live') media.clear();
      if (value === 'missing') placeholder.querySelector('strong').textContent = label;
      progress.setAttribute('aria-label', label);
      if (!steps.length) progress.textContent = `${label}…`;
      else if (value === 'loading') {
        completed.clear();
        renderProgress();
      }
      placeholder.inert = value !== 'missing';
      loading.setAttribute('aria-hidden', String(value !== 'loading'));
    },
    complete(step) {
      if (completed.has(step) || !steps.some(({ dataset }) => dataset.cameraStep === step)) return false;
      completed.add(step);
      renderProgress();
      if (completed.size === steps.length) this.state('live');
      return true;
    },
    active(value) { frame.dataset.active = String(value); },
  };
}
