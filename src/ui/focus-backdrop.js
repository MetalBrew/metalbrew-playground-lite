import { createFocusMotion, focusGeometry, focusPose } from './focus-motion.js';
import './focus-backdrop.css';

export function createFocusBackdrop() {
  const backdrop = document.createElement('div');
  backdrop.className = 'focus-backdrop';
  backdrop.setAttribute('aria-hidden', 'true');
  backdrop.innerHTML = `<div class="focus-backdrop-blur"></div>
    <div class="focus-backdrop-blur focus-backdrop-blur-middle"></div>
    <div class="focus-backdrop-blur focus-backdrop-blur-center"></div>
    <div class="focus-backdrop-shade"></div>`;
  return backdrop;
}

export function renderFocusBackdrop(
  backdrop,
  { centerX, centerY, width, height, appearance },
  viewportWidth,
  viewportHeight,
) {
  backdrop.style.setProperty('--focus-center-x', `${centerX}px`);
  backdrop.style.setProperty('--focus-center-y', `${centerY}px`);
  backdrop.style.setProperty('--focus-halo-x', `${width / 2 + viewportWidth * 0.54}px`);
  backdrop.style.setProperty('--focus-halo-y', `${height / 2 + viewportHeight * 0.62}px`);
  backdrop.style.setProperty('--focus-appearance', appearance);
}

export function createPanelFocus(host, { clearTrigger = false } = {}) {
  const backdrop = createFocusBackdrop();
  backdrop.hidden = true;
  backdrop.classList.toggle('clear-trigger', clearTrigger);
  host.prepend(backdrop);
  let origin, panel;
  const motion = createFocusMotion(
    (pose) => renderFocusBackdrop(backdrop, focusGeometry(pose), innerWidth, innerHeight),
    () => {
      backdrop.hidden = !panel;
    },
  );
  function update() {
    if (!panel) return;
    if (!panel.isConnected) return toggle(open.get(panel), panel, false);
    if (!panel.offsetHeight || !panel.offsetWidth) return;
    if (clearTrigger) {
      const rect = open.get(panel).getBoundingClientRect();
      backdrop.style.setProperty('--trigger-x', rect.left + rect.width / 2 + 'px');
      backdrop.style.setProperty('--trigger-y', rect.top + rect.height / 2 + 'px');
      backdrop.style.setProperty('--trigger-radius', Math.max(rect.width, rect.height) * 0.64 + 'px');
    }
    const dock = panel.offsetParent?.getBoundingClientRect();
    const target = focusPose(
      {
        left: (dock?.left ?? 0) + panel.offsetLeft,
        top: (dock?.top ?? 0) + panel.offsetTop,
        width: panel.offsetWidth,
        height: panel.offsetHeight,
      },
      1,
    );
    if (backdrop.hidden) {
      backdrop.hidden = false;
      motion.start(origin, target);
    } else motion.retarget(target);
  }
  const observer = new ResizeObserver(update);
  const open = new Map();
  function toggle(trigger, menu, visible) {
    if (host.inert || !host.isConnected) return;
    if (visible) open.set(menu, trigger);
    else open.delete(menu);
    const next = [...open.keys()].at(-1);
    if (next === panel) return;
    observer.disconnect();
    panel = next;
    if (panel) {
      origin = focusPose(open.get(panel).getBoundingClientRect(), 0);
      update();
      observer.observe(panel);
      if (clearTrigger) {
        observer.observe(host);
        observer.observe(open.get(panel).parentElement);
      }
    } else if (!backdrop.hidden) motion.retarget(origin);
  }
  return {
    toggle,
    dispose() {
      observer.disconnect();
      motion.stop();
      backdrop.remove();
      open.clear();
    },
  };
}
