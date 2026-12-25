import { clamp } from './math.js';
import { mobileDevice } from './device.js';
import { motion } from './lite-motion.js';
import { msg } from '../locales/index.js';
import { demoFor } from '../demos/index.js';
import { sceneEntry } from '../scenes/index.js';

export const mobileWorkspace = matchMedia('(max-width: 1052px)');
export const sideBySide = matchMedia('(min-width: 560px) and (orientation: landscape)');
export const touchInput = matchMedia('(any-pointer: coarse)');
export { mobileDevice };
export const mobileHome = () =>
  document.querySelector(mobileDevice ? '.mobile-explore-back' : '.mobile-catalog-open');

export function canOpenOnDevice(name) {
  const entry = sceneEntry(name);
  if (!entry || !mobileDevice) return !!entry;
  return !entry.teleop || !!demoFor(name);
}

export function sheetPlayback(root) {
  return root.querySelector('.demo-playback:not([inert]), .studio-player:not([hidden])');
}

const stops = ['expanded', 'half', 'collapsed'];
const dragThreshold = 6;
const springRate = 19;
const projectTime = 0.18;
const headerTarget = '.mobile-sheet-header';

export function createMobileSheet(root, sidebar) {
  const track = document.createElement('div');
  track.className = 'mobile-sheet-track';
  const anchor = document.createElement('div');
  anchor.className = 'mobile-sheet-anchor';
  const header = document.createElement('div');
  header.className = 'mobile-sheet-header';
  const grip = document.createElement('button');
  grip.type = 'button';
  grip.className = 'mobile-sheet-grip';
  header.append(grip);
  anchor.append(header);
  root.insertBefore(track, sidebar);

  let panel = sidebar;
  let gesture,
    positions,
    top,
    target = 'half',
    frame = 0,
    animation,
    suppressClick = false;
  const enabled = () => mobileWorkspace.matches && !sideBySide.matches;

  function paint(next) {
    if (top !== next) root.style.setProperty('--sheet-top', `${next}px`);
    top = next;
    root.dispatchEvent(
      new CustomEvent('sheetposition', {
        detail: { top, half: positions.half, collapsed: positions.collapsed },
      }),
    );
  }

  function updateState(state, atRest) {
    const collapsed = state === 'collapsed';
    root.dataset.sheet = state;
    const expands = collapsed || (state === 'half' && 'expanded' in positions);
    grip.setAttribute('aria-label', expands ? msg.mobile.expand : msg.mobile.collapse);
    grip.setAttribute('aria-expanded', String(!collapsed));
    if (
      atRest &&
      collapsed &&
      panel.contains(document.activeElement) &&
      !document.activeElement.closest('.cr-nav')
    )
      grip.focus({ preventScroll: true });
    const hidden = atRest && collapsed;
    if (hidden !== panel.hasAttribute('data-sheet-collapsed')) {
      panel.toggleAttribute('data-sheet-collapsed', hidden);
    }
  }

  function render(now) {
    frame = 0;
    if (gesture?.dragging) {
      paint(gesture.top);
      return;
    }
    if (!animation) return;
    const { start, from, to, velocity } = animation;
    const elapsed = Math.max(0, (now - start) / 1000);
    const distance = from - to;
    const decay = Math.exp(-springRate * elapsed);
    const step = (velocity + springRate * distance) * elapsed;
    const offset = (distance + step) * decay;
    const speed = (velocity - springRate * step) * decay;
    if ((Math.abs(offset) < 0.35 && Math.abs(speed) < 5) || elapsed > 0.65) {
      animation = null;
      paint(to);
      updateState(target, true);
    } else {
      paint(clamp(to + offset, positions.expanded ?? positions.half, positions.collapsed));
      schedule();
    }
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(render);
  }

  function settle(state, velocity = 0, immediate = false) {
    if (!positions) return;
    target = state in positions ? state : 'half';
    const to = positions[target];
    if (top === undefined || Math.abs(top - to) < 0.35 || immediate || motion.reduced()) {
      animation = null;
      paint(to);
      updateState(target, true);
      return;
    }
    updateState(target, false);
    const direction = Math.sign(to - top);
    const speed = clamp(velocity * direction, -900, springRate * Math.abs(to - top));
    animation = { start: performance.now(), from: top, to, velocity: direction * speed };
    schedule();
  }

  function measure() {
    if (!enabled() || !track.getClientRects().length) return;
    const expanded = track.offsetTop,
      collapsed = expanded + track.offsetHeight;
    const height = document.documentElement.clientHeight;
    const playback = sheetPlayback(root);
    const reserved = playback
      ? playback.offsetHeight + parseFloat(getComputedStyle(root).getPropertyValue('--sheet-playback-gap'))
      : 0;
    const tabbed = panel.classList.contains('cr-sidebar');
    const content = tabbed
      ? height
      : [...panel.children].reduce((sum, card) => sum + card.offsetHeight, 0) +
        parseFloat(getComputedStyle(panel).paddingBottom);
    const half = clamp(Math.max(height * 0.45 + reserved, height - content), expanded, collapsed);
    const next = { half, collapsed };
    const full = Math.max(expanded, height - content);
    if (half > full + 12) next.expanded = full;
    if (positions && stops.every((state) => positions[state] === next[state])) return;
    const wasMoving = !!animation;
    positions = next;
    if (!gesture?.dragging) settle(target, 0, !wasMoving);
  }

  function start(x, y, id, time, fromHeader) {
    if (!positions) return;
    const interrupted = fromHeader && !!animation;
    if (interrupted) animation = null;
    gesture = { x, y, id, time, fromHeader, origin: target, interrupted };
  }

  function move(x, y, time) {
    const delta = y - gesture.y;
    if (!gesture.dragging) {
      if (Math.max(Math.abs(delta), Math.abs(x - gesture.x)) < dragThreshold) return false;
      if (
        Math.abs(delta) < Math.abs(x - gesture.x) ||
        (!gesture.fromHeader && delta < 0 && (target !== 'half' || !positions.expanded))
      ) {
        finish(time, true);
        return false;
      }
      animation = null;
      gesture.dragging = true;
      gesture.startTop = top;
      gesture.samples = [{ y: gesture.y, time: gesture.time }];
      suppressClick = true;
      if (panel.hasAttribute('data-sheet-collapsed')) {
        panel.removeAttribute('data-sheet-collapsed');
      }
      root.classList.add('is-sheet-dragging');
    }
    const samples = gesture.samples;
    samples.push({ y, time });
    while (samples.length > 2 && (samples.length > 12 || time - samples[1].time > 85)) samples.shift();
    gesture.top = clamp(gesture.startTop + delta, positions.expanded ?? positions.half, positions.collapsed);
    schedule();
    return true;
  }

  function finish(time, cancel = false) {
    if (!gesture) return;
    const { dragging, samples, origin, interrupted, top: releaseTop } = gesture;
    gesture = null;
    if (!dragging) {
      if (interrupted) settle(origin);
      return;
    }
    root.classList.remove('is-sheet-dragging');
    paint(clamp(releaseTop, positions.expanded ?? positions.half, positions.collapsed));
    const last = samples.at(-1);
    const first = samples.find((sample) => last.time - sample.time <= 100) ?? samples[0];
    const duration = last.time - first.time;
    const velocity =
      !cancel && time - last.time < 90 && duration > 0
        ? clamp(((last.y - first.y) * 1000) / Math.max(16, duration), -3500, 3500)
        : 0;
    const travel = positions.collapsed - (positions.expanded ?? positions.half);
    const limit = travel * 0.34;
    const inBounds = releaseTop > (positions.expanded ?? positions.half) && releaseTop < positions.collapsed;
    const momentum = clamp(velocity * projectTime, -limit, limit);
    const projected = top + (inBounds ? momentum : 0);
    const nearest = stops
      .filter((state) => state in positions)
      .reduce((best, state) =>
        Math.abs(positions[state] - projected) < Math.abs(positions[best] - projected) ? state : best,
      );
    settle(cancel ? origin : nearest, velocity);
  }

  root.addEventListener('pointerdown', (event) => {
    if (
      event.button !== 0 ||
      !event.isPrimary ||
      gesture ||
      !enabled() ||
      !event.target.closest(headerTarget)
    )
      return;
    suppressClick = false;
    start(event.clientX, event.clientY, event.pointerId, event.timeStamp, true);
    event.target.setPointerCapture(event.pointerId);
  });
  root.addEventListener('pointermove', (event) => {
    if (gesture?.fromHeader && gesture.id === event.pointerId)
      move(event.clientX, event.clientY, event.timeStamp);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    root.addEventListener(type, (event) => {
      if (!gesture?.fromHeader || gesture.id !== event.pointerId) return;
      const last = gesture.samples?.at(-1);
      if (type === 'pointerup' && event.clientY !== (last?.y ?? gesture.y))
        move(event.clientX, event.clientY, event.timeStamp);
      finish(event.timeStamp, type !== 'pointerup');
    });
  }
  root.addEventListener(
    'pointerdown',
    () => {
      suppressClick = false;
    },
    true,
  );
  root.addEventListener(
    'click',
    (event) => {
      if (
        suppressClick &&
        event.detail &&
        event.target.closest('.mobile-sheet-header, .mobile-sheet-panels')
      ) {
        suppressClick = false;
        event.stopImmediatePropagation();
        event.preventDefault();
      }
    },
    true,
  );
  grip.addEventListener('click', () => {
    if (!positions) return;
    settle(target === 'half' ? ('expanded' in positions ? 'expanded' : 'collapsed') : 'half');
  });
  grip.addEventListener('keydown', (event) => {
    if (!positions) return;
    const available = stops.filter((state) => state in positions);
    const index = available.indexOf(target);
    const next = {
      ArrowUp: available[index - 1],
      ArrowDown: available[index + 1],
      Home: available[0],
      End: 'collapsed',
    }[event.key];
    if (next) {
      event.preventDefault();
      settle(next);
    }
  });

  function startScroll(event) {
    if (!enabled()) return;
    if (gesture?.fromHeader || event.target.closest(headerTarget)) return;
    if (event.touches.length !== 1) {
      finish(event.timeStamp, true);
      return;
    }
    if (
      panel.scrollTop > 1 ||
      event.target.closest(
        'button, a, input, label, select, textarea, [contenteditable], .cm-editor, .cr-nav, .cr-tree, .studio-composer, [role=slider]',
      )
    )
      return;
    for (let element = event.target; element !== panel; element = element.parentElement) {
      if (element.scrollTop > 1 && /auto|scroll/.test(getComputedStyle(element).overflowY)) return;
    }
    const { clientX, clientY, identifier } = event.touches[0];
    start(clientX, clientY, identifier, event.timeStamp, false);
  }
  function moveScroll(event) {
    if (!gesture || gesture.fromHeader) return;
    const touch = [...event.changedTouches].find(({ identifier }) => identifier === gesture.id);
    if (!touch) return;
    if (!event.cancelable || panel.scrollTop > 1) {
      finish(event.timeStamp, true);
      return;
    }
    if (move(touch.clientX, touch.clientY, event.timeStamp)) event.preventDefault();
  }
  function endScroll(event) {
    if (
      gesture &&
      !gesture.fromHeader &&
      [...event.changedTouches].some(({ identifier }) => identifier === gesture.id)
    )
      finish(event.timeStamp, event.type === 'touchcancel');
  }

  const cards = new ResizeObserver(measure);
  cards.observe(track, { box: 'border-box' });
  const children = new MutationObserver((records) => {
    for (const { addedNodes, removedNodes } of records) {
      for (const card of removedNodes) if (card.nodeType === 1) cards.unobserve(card);
      for (const card of addedNodes) if (card.nodeType === 1) cards.observe(card, { box: 'border-box' });
    }
    measure();
  });

  function reset() {
    gesture = animation = null;
    target = panel.querySelector(':scope > :is(.cr-chat,.notebook-window):not([hidden])')
      ? 'expanded'
      : 'half';
    suppressClick = false;
    positions = top = undefined;
    root.classList.remove('is-sheet-dragging');
    panel.removeAttribute('data-sheet-collapsed');
    panel.removeEventListener('touchmove', moveScroll);
    delete root.dataset.sheet;
    root.style.removeProperty('--sheet-top');
    if (!enabled()) return;
    panel.addEventListener('touchmove', moveScroll, { passive: false });
    measure();
  }

  function setPanel(next) {
    panel.removeEventListener('touchstart', startScroll);
    panel.removeEventListener('touchmove', moveScroll);
    panel.removeEventListener('touchend', endScroll);
    panel.removeEventListener('touchcancel', endScroll);
    for (const card of panel.children) cards.unobserve(card);
    children.disconnect();
    panel.removeAttribute('data-sheet-collapsed');
    panel = next;
    panel.prepend(anchor);
    grip.setAttribute('aria-controls', panel.id);
    panel.addEventListener('touchstart', startScroll, { passive: true });
    panel.addEventListener('touchend', endScroll, { passive: true });
    panel.addEventListener('touchcancel', endScroll, { passive: true });
    for (const card of panel.children) cards.observe(card, { box: 'border-box' });
    children.observe(panel, { childList: true });
    reset();
  }
  root.addEventListener('sheetrequest', ({ detail }) => {
    if (enabled()) settle(detail);
  });
  root.addEventListener('focusin', (event) => {
    if (
      enabled() &&
      panel.contains(event.target) &&
      event.target.matches('input:not([type=range],[type=checkbox]), textarea, [contenteditable=true]')
    )
      settle('expanded');
  });
  mobileWorkspace.addEventListener('change', reset);
  sideBySide.addEventListener('change', reset);
  setPanel(sidebar);
  return { reset, measure, setPanel };
}
