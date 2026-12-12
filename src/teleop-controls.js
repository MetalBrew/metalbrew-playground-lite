import { icon } from './runtime.js';

export const sessionEndButton = (label, attributes = '') => `<button type="button" class="session-end danger-action" ${attributes}>${icon('stop', 16)}<span>${label}</span></button>`;

export function handSidePicker({ action, compact = false, shortcut = '' } = {}) {
  const label = shortcut ? '选择控制的手，快捷键 W' : '选择控制的手';
  const sides = [0, 1].map((side) => `<button type="button" data-hand-side="${side}"${action ? ` data-action="${action}-${side}"` : ''}>${icon('palm', compact ? 21 : 27)}<span>${side ? '右手' : '左手'}</span></button>`).join('');
  const picker = `<div class="segmented choice-group phone-side${compact ? ' gesture-side-picker' : ''}" role="group" aria-label="${label}" data-hand-side-picker>${sides}</div>`;
  return shortcut ? `<div class="hand-side-controls">${picker}${shortcut}</div>` : picker;
}

export function updateHandSidePicker(picker, side) {
  picker.querySelectorAll('[data-hand-side]').forEach((button) => {
    const selected = Number(button.dataset.handSide) === side;
    button.setAttribute('aria-pressed', String(selected));
  });
}

export const key = (text) => `<kbd data-key="${text === '␣' ? 'Space' : `Key${text}`}"${text === '␣' ? ' class="space-key" aria-label="空格键"' : ''}><span>${text}</span></kbd>`;

export const gripTarget = (side, grippers) => `${side ? '右' : '左'}${grippers ? '侧夹爪' : '手'}`;

export function teleopGripControls(action) {
  const buttons = [0, 1].map((side) => `<button type="button" data-teleop-grip="${side}" aria-keyshortcuts="${side ? 'E' : 'Q'}"${action ? ` data-action="${action}-${side}"` : ''}>${key(side ? 'E' : 'Q')}<strong>开合 <small></small></strong></button>`).join('');
  return `<div class="grip-controls teleop-grip-controls" role="group" aria-label="开合末端执行器">${buttons}</div>`;
}

export function updateTeleopGrips(container, closed, grippers, ready) {
  container.querySelectorAll('[data-teleop-grip]').forEach((button) => {
    const side = Number(button.dataset.teleopGrip);
    button.classList.toggle('selected', closed[side]);
    button.setAttribute('aria-pressed', String(closed[side]));
    button.disabled = !ready;
    const target = gripTarget(side, grippers);
    button.setAttribute('aria-label', `开合${target}`);
    button.querySelector('small').textContent = target;
  });
}
