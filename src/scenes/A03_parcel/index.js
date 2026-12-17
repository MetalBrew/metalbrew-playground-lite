import { msg } from '../../locales/index.js';
import { setStatusData, setStatusText } from '../shared/status-panel.js';
export { default as intro, demoIntro } from './intro.js';

export const panel = ({ button }) => `<div class="button-row">${button('belt', msg.parcels.pause, '', 'data-running="true"')}${button('objects', msg.parcels.reset)}</div><label class="field">${msg.demo.beltSpeed} <output id="belt-value">0.06 m/s</output><input id="belt-speed" type="range" min="0.01" max="0.2" step="0.01" value="0.06"></label><div class="observation"><span>${msg.parcels.manual}</span><strong>${msg.parcels.types}</strong></div>`;

function updateBeltButton(button, running) {
  setStatusData(button, 'running', running);
  setStatusText(button, running ? msg.parcels.pause : msg.parcels.start);
}

export function observe({ belt, beltSpeed }, { detail }) {
  if (belt === undefined) return;
  updateBeltButton(detail.querySelector('[data-action="belt"]'), belt);
  const speed = detail.querySelector('#belt-speed');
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
