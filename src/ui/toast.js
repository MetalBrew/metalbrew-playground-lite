import { msg } from '../locales/index.js';
import { button, element } from './controls.js';
import { icon } from './lite-icons.js';
import './toast.css';

let stack;

export function toast(message, { type = 'info', persistent = false, action, signal } = {}) {
  if (!message || signal?.aborted) return;
  if (!stack) {
    stack = element('div', 'toast-stack');
    stack.popover = 'manual';
    document.body.append(stack);
  }
  if (!stack.matches(':popover-open')) stack.showPopover();

  const row = element('div', 'toast-row');
  const clip = element('div', 'toast-clip');
  const card = element('div', 'toast-card glass');
  card.dataset.type = type;
  card.innerHTML = icon(type === 'error' ? 'caution' : type === 'success' ? 'check' : 'tips', 20);
  const text = element('span', 'toast-text', message);
  text.setAttribute('role', type === 'error' ? 'alert' : 'status');
  card.append(text);
  clip.append(card);
  row.append(clip);

  let timer;
  function close() {
    if (row.inert) return;
    clearTimeout(timer);
    signal?.removeEventListener('abort', close);
    row.inert = true;
    const remove = () => {
      row.remove();
      if (!stack.childElementCount) stack.hidePopover();
    };
    const animations = row.getAnimations();
    if (animations.length) Promise.allSettled(animations.map((a) => a.finished)).then(remove);
    else remove();
  }
  if (action) {
    const link = action.href && element('a', '', action.label);
    const control = link || button(action.label);
    control.className = 'toast-action';
    if (link) {
      link.href = action.href;
      link.onclick = close;
    } else {
      control.onclick = async () => {
        control.disabled = true;
        try {
          const result = await action.run();
          if (!result?.error) close();
        } catch (error) {
          toast(error.message, { type: 'error' });
        } finally {
          control.disabled = false;
        }
      };
    }
    card.append(control);
  }
  const dismiss = button(msg.createMode.close, null, close);
  dismiss.className = 'toast-close';
  dismiss.innerHTML = icon('close', 16);
  card.append(dismiss);
  if (!persistent) {
    const resume = () => {
      clearTimeout(timer);
      if (!row.inert && !card.matches(':hover, :focus-within')) timer = setTimeout(close, 4000);
    };
    card.onpointerenter = card.onfocusin = () => clearTimeout(timer);
    card.onpointerleave = resume;
    card.onfocusout = () => queueMicrotask(resume);
    timer = setTimeout(close, 4000);
  }
  signal?.addEventListener('abort', close, { once: true });
  stack.prepend(row);
  stack.scrollTop = 0;
  return close;
}
