import { msg } from './messages.js';
import { setStatusData, setStatusText } from '@lite/shared/status-panel.js';
export const demoIntro = msg.parcels.demo;

function updateBeltButton(button, running) {
  setStatusData(button, 'running', running);
  setStatusText(button, running ? msg.parcels.pause : msg.parcels.start);
}

export function observe({ belt, beltSpeed }, { detail }) {
  if (belt === undefined) return;
  const button = detail.querySelector('[data-command="belt"]');
  const speed = detail.querySelector('#belt-speed');
  if (!button || !speed) return;
  updateBeltButton(button, belt);
  if (document.activeElement !== speed && speed.valueAsNumber !== beltSpeed) speed.valueAsNumber = beltSpeed;
  setStatusText(detail.querySelector('#belt-value'), `${beltSpeed.toFixed(2)} m/s`);
}

export function action(action, button, { command }) {
  if (action !== 'belt') return;
  const running = button.dataset.running !== 'true';
  updateBeltButton(button, running);
  command('belt', { value: running });
  return true;
}

export function input(target, { root, command }) {
  if (target.id !== 'belt-speed') return;
  const speed = target.valueAsNumber;
  setStatusText(root.querySelector('#belt-value'), `${speed.toFixed(2)} m/s`);
  command('belt', { speed });
}
