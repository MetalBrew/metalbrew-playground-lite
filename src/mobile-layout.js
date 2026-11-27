import Expand from '@icon-park/svg/es/icons/ExpandTextInput';
import Collapse from '@icon-park/svg/es/icons/CollapseTextInput';
import { demoFor } from './demos.js';
import { sceneEntry, scenarios } from './scenes/index.js';

export const mobileWorkspace = matchMedia('(max-width: 720px), (pointer: coarse) and (max-width: 960px) and (max-height: 560px)');
export const isTeleopScene = (entry) => scenarios.includes(entry) && entry.teleop !== false;
export function canOpenOnMobile(name) {
  const entry = sceneEntry(name);
  return !!entry && (!isTeleopScene(entry) || !!demoFor(name));
}

const stops = ['expanded', 'half', 'collapsed'];
const gripIcon = (symbol) => `<span class="icon" aria-hidden="true">${symbol({ size: 24, theme: 'outline', strokeWidth: 6, fill: 'currentColor' })}</span>`;
const dragThreshold = 8;

export function createMobileSheet(root, panel) {
  const header = document.createElement('div');
  header.className = 'mobile-sheet-header';
  const grip = document.createElement('button');
  grip.type = 'button';
  grip.className = 'mobile-sheet-grip';
  panel.id = 'workspace-panels';
  grip.setAttribute('aria-controls', panel.id);
  header.append(grip);
  root.append(header);
  let gesture, suppressClick = false;

  function settle(state) {
    const changed = root.dataset.sheet !== state;
    root.dataset.sheet = state;
    const collapsed = state === 'collapsed';
    grip.innerHTML = gripIcon(state === 'expanded' ? Collapse : Expand);
    grip.setAttribute('aria-label', state === 'expanded' ? '收回详情栏' : '展开详情栏');
    grip.setAttribute('aria-expanded', String(!collapsed));
    panel.toggleAttribute('data-sheet-collapsed', collapsed);
    if (collapsed && panel.contains(document.activeElement)) grip.focus({ preventScroll: true });
    root.classList.remove('is-sheet-dragging');
    root.style.removeProperty('--sheet-gesture-top');
    if (changed) root.dispatchEvent(new Event('sheetchange'));
  }

  function start(x, y, id, fromGrip) {
    gesture = { x, y, id, fromGrip, origin: root.dataset.sheet };
  }

  function move(x, y) {
    const delta = y - gesture.y;
    if (!gesture.positions) {
      if (Math.abs(delta) < dragThreshold) return false;
      if (Math.abs(delta) < Math.abs(x - gesture.x) || (!gesture.fromGrip && delta < 0)) {
        gesture = null;
        return false;
      }
      root.classList.add('is-sheet-dragging');
      gesture.positions = stops.map((state) => {
        root.dataset.sheet = state;
        return header.offsetTop;
      });
      root.dataset.sheet = gesture.origin;
      const index = stops.indexOf(gesture.origin);
      gesture.index = index;
      gesture.min = gesture.positions[Math.max(0, index - 1)];
      gesture.max = gesture.positions[Math.min(stops.length - 1, index + 1)];
    }
    gesture.top = Math.min(gesture.max, Math.max(gesture.min, gesture.positions[gesture.index] + delta));
    root.style.setProperty('--sheet-gesture-top', `${gesture.top}px`);
    return true;
  }

  function finish(cancel = false) {
    if (!gesture) return;
    const { positions, top, origin } = gesture;
    gesture = null;
    if (!positions) return;
    const nearest = positions.reduce((best, position, index) =>
      Math.abs(position - top) < Math.abs(positions[best] - top) ? index : best, stops.indexOf(origin));
    header.getBoundingClientRect();
    settle(cancel ? origin : stops[nearest]);
  }

  grip.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || gesture) return;
    suppressClick = false;
    start(event.clientX, event.clientY, event.pointerId, true);
    grip.setPointerCapture(event.pointerId);
  });
  grip.addEventListener('pointermove', (event) => {
    if (gesture?.id === event.pointerId && move(event.clientX, event.clientY)) suppressClick = true;
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    grip.addEventListener(type, (event) => { if (gesture?.id === event.pointerId) finish(type !== 'pointerup'); });
  }
  grip.addEventListener('click', (event) => {
    if (suppressClick && event.detail !== 0) { suppressClick = false; return; }
    settle(root.dataset.sheet === 'half' ? 'expanded' : 'half');
  });
  grip.addEventListener('keydown', (event) => {
    const next = { ArrowUp: 'expanded', ArrowDown: 'half', Home: 'expanded', End: 'collapsed' }[event.key];
    if (next) { event.preventDefault(); settle(next); }
  });

  panel.addEventListener('touchstart', (event) => {
    if (gesture?.fromGrip) return;
    if (event.touches.length !== 1) { finish(true); return; }
    if (!mobileWorkspace.matches || panel.scrollTop > 1 || event.target.closest('input, select, textarea, [contenteditable], .cm-editor')) return;
    for (let target = event.target; target !== panel; target = target.parentElement) {
      if (target.scrollTop > 1 && /auto|scroll/.test(getComputedStyle(target).overflowY)) return;
    }
    const { clientX, clientY, identifier } = event.touches[0];
    start(clientX, clientY, identifier, false);
  }, { passive: true });
  panel.addEventListener('touchmove', (event) => {
    if (!gesture || gesture.fromGrip) return;
    const touch = [...event.changedTouches].find(({ identifier }) => identifier === gesture.id);
    if (!touch) return;
    if (!event.cancelable || panel.scrollTop > 1) { finish(true); return; }
    if (move(touch.clientX, touch.clientY)) event.preventDefault();
  }, { passive: false });
  for (const type of ['touchend', 'touchcancel']) {
    panel.addEventListener(type, (event) => {
      if (gesture && !gesture.fromGrip && [...event.changedTouches].some(({ identifier }) => identifier === gesture.id)) finish(type === 'touchcancel');
    }, { passive: true });
  }
  const reset = () => { finish(true); settle('half'); };
  window.addEventListener('resize', () => finish(true));
  reset();
  return { reset };
}
