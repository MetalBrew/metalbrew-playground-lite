import { renderGlyph } from './lite-icons.js';

export function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function rangeDetent(input, initial, tolerance) {
  const ratio = (initial - input.min) / (input.max - input.min);
  input.classList.add('range-detents');
  input.style.setProperty('--range-default', `calc(16px + (100% - 32px) * ${ratio})`);
  return () => {
    if (Math.abs(input.valueAsNumber - initial) < tolerance) input.valueAsNumber = initial;
    return input.valueAsNumber;
  };
}

export function button(title, icon, action, label = '') {
  const node = element('button', 'cr-button');
  node.type = 'button';
  node.title = title;
  node.setAttribute('aria-label', title);
  if (icon) node.innerHTML = renderGlyph(icon, 18, { strokeWidth: 3.2 });
  if (label || !icon) node.append(label || title);
  node.onclick = action;
  return node;
}

export function menuButton(title, icon, items, label = '') {
  const menu = element('div', 'cr-menu');
  const trigger = button(title, icon, null, label);
  attachPopover(trigger, menu, () => menu.replaceChildren(...items()));
  menu.addEventListener(
    'click',
    (event) => {
      if (event.target.closest('button')) menu.hidePopover();
    },
    { capture: true },
  );
  menu.onkeydown = (event) => {
    if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...menu.querySelectorAll('button:enabled')];
    buttons[
      (buttons.indexOf(document.activeElement) + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) %
        buttons.length
    ]?.focus();
  };
  const group = element('div', 'cr-menu-group');
  group.append(trigger, menu);
  return group;
}

export function attachPopover(trigger, menu, prepare, { above = false } = {}) {
  menu.popover = 'auto';
  trigger.popoverTargetElement = menu;
  trigger.setAttribute('aria-haspopup', menu.getAttribute('role') || 'true');
  menu.onbeforetoggle = (event) => {
    if (event.newState === 'open') prepare?.();
  };
  menu.ontoggle = () => {
    const open = menu.matches(':popover-open');
    trigger.setAttribute('aria-expanded', String(open));
    if (!open) return;
    const rect = trigger.getBoundingClientRect();
    menu.style.left =
      Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, rect.right - menu.offsetWidth)) + 'px';
    if (above) {
      menu.style.bottom = innerHeight - rect.top + 6 + 'px';
      menu.style.setProperty('--popover-space', Math.max(0, rect.top - 18) + 'px');
    } else {
      menu.style.top =
        (rect.bottom + menu.offsetHeight + 12 < innerHeight
          ? rect.bottom + 4
          : Math.max(8, rect.top - menu.offsetHeight - 4)) + 'px';
    }
    menu.querySelector('select:enabled, button:enabled')?.focus({ preventScroll: true });
  };
}
