import Close from '@icon-park/svg/es/icons/Close';
import LinkBreak from '@icon-park/svg/es/icons/LinkBreak';
import { msg } from '../locales/index.js';
import { renderGlyph } from './lite-icons.js';
import { button } from './controls.js';

export function disconnectButton(action, device = '') {
  const control = button('', null, action);
  setDisconnectAction(control, false, device);
  control.className = 'disconnect-button';
  return control;
}

export function setDisconnectAction(control, pending, device = '') {
  const label = pending ? msg.robot.cancel : msg.robot.disconnect;
  const title = device ? label + ' ' + device : label;
  if (control.title === title) return;
  control.title = title;
  control.setAttribute('aria-label', title);
  control.innerHTML = renderGlyph(pending ? Close : LinkBreak, 16) + label;
}
