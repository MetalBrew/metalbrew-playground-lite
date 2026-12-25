import { labelEditor } from './placement.js';
import { Color } from 'three';
import { msg } from '../locales/index.js';
import { element } from '../ui/controls.js';

export function robotLabel(id, color, choose, place) {
  const root = element('div', 'nb-robot-label');
  root.style.setProperty('--robot-color', color);
  const { r, g, b } = new Color(color);
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  root.style.setProperty('--robot-ink', luminance > 0.179 ? '#000' : '#fff');

  const badge = element(choose ? 'button' : 'span', 'scene-badge nb-robot-badge', id);
  if (choose) {
    badge.type = 'button';
    badge.onclick = () => choose(id);
  }
  const stack = element('div', 'nb-robot-messages');
  stack.setAttribute('aria-hidden', 'true');
  root.append(badge, stack);
  labelEditor(root, () => place(id));
  document.querySelector('#scene-sprites').append(root);

  function post({ to, text }) {
    const row = element('div', 'nb-robot-message');
    const clip = element('div', '');
    const bubble = element('div', 'nb-robot-bubble');
    if (to != null) bubble.append(element('strong', '', msg.createMode.teamTo(to)));
    bubble.append(element('span', '', text));
    clip.append(bubble);
    row.append(clip);
    row.onanimationend = (event) => {
      if (event.animationName === 'nb-message-out') row.remove();
    };
    stack.append(row);
    if (stack.childElementCount > 8) stack.firstChild.remove();
  }

  let lastX, lastY;
  function position(x, y) {
    if (x === lastX && y === lastY) return;
    root.style.transform = `translate(${x}px,${y}px) translate(-50%,-100%)`;
    if (x !== lastX) stack.style.setProperty('--anchor-x', x + 'px');
    if (y !== lastY) stack.style.setProperty('--anchor-y', y + 'px');
    lastX = x;
    lastY = y;
  }
  return { root, badge, stack, post, position };
}
