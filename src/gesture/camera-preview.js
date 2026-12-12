import { msg } from '../language.js';
import Camera from '@icon-park/svg/es/icons/Camera';
import { stepIndicator, updateLoadingStep } from '../loading-step.js';
import { bindCameraMedia } from './camera-media.js';
import { gestureGlyph } from './graphics.js';
import './camera-preview.css';

const trackingSteps = [
  ['model', msg.camera.handModel, 42],
  ['environment', msg.camera.preparingRuntime, 20],
  ['ready', msg.camera.ready, 38],
];

export function cameraPreview({ label, retry = false, overlay = false, remote = false }) {
  const placeholder = `${gestureGlyph(Camera, 40)}<strong>${msg.camera.accessRequired}</strong>`;
  const tracking = overlay || remote;
  const media = remote ? `<div class="gesture-remote-status">${gestureGlyph(Camera, 36)}<strong>${label}</strong></div>`
    : `<canvas data-camera-fill hidden aria-hidden="true"></canvas><video autoplay playsinline muted aria-label="${label}"></video><canvas data-camera-frame hidden aria-hidden="true"></canvas>`;
  return `<div class="gesture-preview${tracking ? ' gesture-tracking-preview' : ''}${remote ? ' gesture-remote-preview' : ''}" data-state="loading">
    <div class="gesture-preview-media">${media}${tracking ? '<canvas data-camera-overlay aria-hidden="true"></canvas>' : ''}</div>
    ${retry ? `<button type="button" class="gesture-preview-placeholder" data-gesture-start>${placeholder}</button>` : `<div class="gesture-preview-placeholder">${placeholder}</div>`}
    <div class="gesture-preview-loading">
      <strong aria-hidden="true">${tracking ? '0%' : msg.camera.opening}</strong>
      ${tracking ? `<ol>${trackingSteps.map(([step, title]) => `<li data-camera-step="${step}">${stepIndicator()}${title}</li>`).join('')}</ol>` : ''}
      <svg aria-hidden="true"><rect pathLength="100"></rect></svg>
    </div>
    <span class="visually-hidden" role="status" data-camera-announcement></span>
  </div>`;
}

export function bindCameraPreview(frame) {
  const media = bindCameraMedia(frame.querySelector('.gesture-preview-media'));
  const loading = frame.querySelector('.gesture-preview-loading');
  const progress = loading.querySelector('strong');
  const announcement = frame.querySelector('[data-camera-announcement]');
  const announce = (message) => { if (announcement.textContent !== message) announcement.textContent = message; };
  const placeholder = frame.querySelector('.gesture-preview-placeholder');
  const steps = [...loading.querySelectorAll('[data-camera-step]')];
  const completed = new Set();
  let loadingLabel = msg.camera.preparing;
  placeholder.inert = true;

  function renderProgress() {
    const pending = steps.find((step) => !completed.has(step.dataset.cameraStep));
    steps.forEach((step) => updateLoadingStep(step, { current: step === pending, done: completed.has(step.dataset.cameraStep) }));
    const value = trackingSteps.reduce((total, [step, , weight]) => total + (completed.has(step) ? weight : 0), 0);
    progress.textContent = `${value}%`;
    if (pending) announce(`${loadingLabel} · ${pending.textContent}`);
    loading.style.setProperty('--tracking-progress', value);
  }

  return {
    ...media,
    state(value, label = value === 'missing' ? msg.camera.accessRequired : msg.camera.preparing) {
      frame.dataset.state = value;
      if (value !== 'live') media.clear();
      if (value === 'missing') placeholder.querySelector('strong').textContent = label;
      if (value === 'loading') {
        if (steps.length) {
          completed.clear();
          loadingLabel = label;
          renderProgress();
        } else {
          progress.textContent = `${label}…`;
          announce(label);
        }
      } else announce(value === 'live' ? msg.camera.readyFeed : label);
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
    active(value) {
      const previous = frame.dataset.active === 'true';
      if (previous === value) return;
      frame.dataset.active = String(value);
      if (frame.dataset.state === 'live') announce(value ? msg.camera.enabled : msg.camera.stopped);
    },
  };
}
