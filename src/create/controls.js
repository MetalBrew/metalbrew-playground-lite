import { renderGlyph } from '../ui/lite-icons.js';

export function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text != null) node.textContent = text;
  return node;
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
  menu.popover = 'auto';
  const trigger = button(title, icon, () => {
    if (menu.matches(':popover-open')) { menu.hidePopover(); return; }
    menu.replaceChildren(...items());
    menu.style.left = menu.style.top = '0px';
    menu.showPopover();
    const rect = trigger.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, rect.right - menu.offsetWidth)) + 'px';
    menu.style.top = (rect.bottom + menu.offsetHeight + 12 < innerHeight
      ? rect.bottom + 4 : Math.max(8, rect.top - menu.offsetHeight - 4)) + 'px';
    menu.querySelector('button:enabled')?.focus({ preventScroll: true });
  }, label);
  trigger.setAttribute('aria-haspopup', 'true');
  menu.ontoggle = () => trigger.setAttribute('aria-expanded', String(menu.matches(':popover-open')));
  menu.addEventListener('click', event => {
    if (event.target.closest('button')) menu.hidePopover();
  }, { capture: true });
  menu.onkeydown = event => {
    if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...menu.querySelectorAll('button:enabled')];
    buttons[(buttons.indexOf(document.activeElement) + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length]?.focus();
  };
  const group = element('div', 'cr-menu-group');
  group.append(trigger, menu);
  return group;
}
