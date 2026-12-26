import { createPanelFocus } from './focus-backdrop.js';

let focus;

// Temporary panels share the toolbar's native dismissal, glass and focus animation.
export function showPanel(trigger, panel, dismiss) {
  focus ??= createPanelFocus(document.body);
  panel.classList.add('cr-popover');
  panel.role = 'dialog';
  panel.popover = 'auto';
  document.body.append(panel);
  function position() {
    if (!trigger.getClientRects().length) return queueMicrotask(dismiss);
    const rect = trigger.getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: h } = panel;
    const x = rect.right - w >= 8 ? rect.right - w : Math.min(rect.left, innerWidth - w - 8);
    const y = rect.top >= h + 16 ? rect.top - h - 8 : Math.min(rect.bottom + 8, innerHeight - h - 8);
    panel.style.left = Math.max(8, x) + 'px';
    panel.style.top = Math.max(8, y) + 'px';
  }
  const observer = new ResizeObserver(position);
  panel.showPopover({ source: trigger });
  observer.observe(trigger);
  observer.observe(panel);
  window.addEventListener('resize', position);
  trigger.setAttribute('aria-expanded', 'true');
  position();
  focus.toggle(trigger, panel, true);
  panel.ontoggle = () => {
    if (!panel.matches(':popover-open')) dismiss();
  };
  return () => {
    observer.disconnect();
    window.removeEventListener('resize', position);
    trigger.setAttribute('aria-expanded', 'false');
    focus.toggle(trigger, panel, false);
    panel.ontoggle = null;
    panel.hidePopover();
    Promise.allSettled(panel.getAnimations().map((a) => a.finished)).then(() => panel.remove());
  };
}
