import { msg } from '../locales/index.js';
import { availableIK, ikSolvers } from '../workspace/ik.js';
import { setPressed } from './choice-state.js';
import { element } from './controls.js';

export function ikPicker(allowOff) {
  const group = element('div', 'segmented choice-group ik-picker');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'IK');
  const modes = allowOff ? { off: msg.createMode.ikOff, ...ikSolvers } : ikSolvers;
  for (const [mode, label] of Object.entries(modes)) {
    const button = element('button', '', label);
    button.type = 'button';
    button.dataset.ik = mode;
    button.disabled = mode !== 'off' && !availableIK(mode);
    if (button.disabled) {
      button.title = msg.createMode.ikUnavailable;
      button.setAttribute('aria-description', button.title);
    }
    group.append(button);
  }
  return group;
}

export function updateIK(group, mode, select) {
  for (const button of group.children) {
    const value = button.dataset.ik;
    setPressed(button, value === mode);
    button.onclick = () => {
      if (mode !== value) select(value);
    };
  }
}
