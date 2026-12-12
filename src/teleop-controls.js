import { msg } from './language.js';
import { icon } from './runtime.js';

export const sessionEndButton = (label, attributes = '') => `<button type="button" class="session-end danger-action" ${attributes}>${icon('stop', 16)}<span>${label}</span></button>`;

export function handSidePicker({ action, compact = false, shortcut = '' } = {}) {
  const label = shortcut ? msg.controls.selectHand : msg.common.chooseHand;
  const sides = [0, 1].map((side) => `<button type="button" data-hand-side="${side}"${action ? ` data-action="${action}-${side}"` : ''}>${icon('palm', compact ? 21 : 27)}<span>${side ? msg.common.rightHand : msg.common.leftHand}</span></button>`).join('');
  const picker = `<div class="segmented choice-group phone-side${compact ? ' gesture-side-picker' : ''}" role="group" aria-label="${label}" data-hand-side-picker>${sides}</div>`;
  return shortcut ? `<div class="hand-side-controls">${picker}${shortcut}</div>` : picker;
}

export function updateHandSidePicker(picker, side) {
  picker.querySelectorAll('[data-hand-side]').forEach((button) => {
    const selected = Number(button.dataset.handSide) === side;
    button.setAttribute('aria-pressed', String(selected));
  });
}

export const key = (text) => `<kbd data-key="${text === '␣' ? 'Space' : `Key${text}`}"${text === '␣' ? ` class="space-key" aria-label="${msg.controls.space}"` : ''}><span>${text}</span></kbd>`;

export const gripTarget = (side, grippers) => `${side ? msg.common.right : msg.common.left}${grippers ? msg.controls.gripper : msg.controls.hand}`;

export function teleopGripControls(action) {
  const buttons = [0, 1].map((side) => `<button type="button" data-teleop-grip="${side}" aria-keyshortcuts="${side ? 'E' : 'Q'}"${action ? ` data-action="${action}-${side}"` : ''}>${key(side ? 'E' : 'Q')}<strong>${msg.controls.grip} <small></small></strong></button>`).join('');
  return `<div class="grip-controls teleop-grip-controls" role="group" aria-label="${msg.controls.toggle}">${buttons}</div>`;
}

export function updateTeleopGrips(container, closed, grippers, ready) {
  container.querySelectorAll('[data-teleop-grip]').forEach((button) => {
    const side = Number(button.dataset.teleopGrip);
    button.classList.toggle('selected', closed[side]);
    button.setAttribute('aria-pressed', String(closed[side]));
    button.disabled = !ready;
    const target = gripTarget(side, grippers);
    button.setAttribute('aria-label', msg.controls.toggleHand(target));
    button.querySelector('small').textContent = target;
  });
}
