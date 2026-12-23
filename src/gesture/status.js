import { msg } from '../locales/index.js';
import Caution from '@icon-park/svg/es/icons/Caution';
import { icon } from '../ui/lite-icons.js';
import { gestureGlyph } from './graphics.js';

export const cameraFeedback = `<div class="gesture-status">
  <div data-camera-error role="status" hidden></div>
  <div data-camera-fov hidden>
    <div class="gesture-fov-message" role="status">
      <span data-fov-sampling>${msg.camera.calibrate(icon('loading', 26))}</span>
      <span data-fov-done>${icon('check', 29)}<span>${msg.camera.fieldOfView} <b></b></span></span>
      <span data-fov-failed>${msg.camera.failed(gestureGlyph(Caution, 27, 3.5))}</span>
    </div>
    <button type="button" data-gesture-calibrate aria-label="${msg.camera.recalibrate}" title="${msg.camera.recalibrate}">${icon('refresh', 22)}</button>
  </div>
</div>`;

export function bindCameraFeedback(node) {
  const error = node.querySelector('[data-camera-error]');
  const fov = node.querySelector('[data-camera-fov]');
  const degreesLabel = fov.querySelector('b');

  return {
    error(message) {
      error.hidden = !message;
      error.textContent = message || '';
    },
    fov(result) {
      fov.hidden = !result || result.state === 'waiting';
      if (fov.hidden) return;
      fov.dataset.state = result.state === 'pending' ? 'sampling' : result.state;
      const degrees = `${Math.round(result.degrees)}°`;
      if (degreesLabel.textContent !== degrees) degreesLabel.textContent = degrees;
    },
  };
}
