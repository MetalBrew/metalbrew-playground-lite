import { mobileDevice } from './device.js';
import { motion } from './lite-motion.js';
import { msg } from '../locales/index.js';
import { demoFor } from '../demos/index.js';
import { sceneEntry, scenarios } from '../scenes/index.js';

const wordmarkSpace = 532;
const narrowWorkspace = Object.fromEntries(Object.entries({ standard: 332, video: 400, demo: 420, notebook: 520 })
  .map(([name, width]) => [name, matchMedia(`(max-width: ${wordmarkSpace + width}px)`)]));
const touchOnly = '(pointer: coarse) and (hover: none) and (not (any-pointer: fine))';
const touchLandscape = matchMedia(`${touchOnly} and (max-width: 960px) and (max-height: 560px)`);
export const mobileHome = matchMedia(`${narrowWorkspace.standard.media}, ${touchLandscape.media}`);
let workspaceWidth = narrowWorkspace.standard;
export const mobileWorkspace = new class extends EventTarget {
  get matches() { return workspaceWidth.matches || touchLandscape.matches; }
}();
let wasNarrow = mobileWorkspace.matches;
function updateMobileWorkspace() {
  const narrow = mobileWorkspace.matches;
  if (wasNarrow === narrow) return;
  wasNarrow = narrow;
  mobileWorkspace.dispatchEvent(new Event('change'));
}
for (const query of [...Object.values(narrowWorkspace), touchLandscape]) {
  query.addEventListener('change', updateMobileWorkspace);
}

export function setMobileWorkspaceScene(name, demo) {
  const entry = sceneEntry(name);
  workspaceWidth = narrowWorkspace[demo && demoFor(name) ? 'demo' : entry?.videoImitation ? 'video' : (entry?.notebook || entry?.studio) ? 'notebook' : 'standard'];
  updateMobileWorkspace();
}

export const touchInput = matchMedia('(any-pointer: coarse)');
export { mobileDevice };
export const isTeleopScene = (entry) => scenarios.includes(entry) && entry.teleop !== false;
export function canOpenOnDevice(name) {
  const entry = sceneEntry(name);
  if (!entry || !mobileDevice) return !!entry;
  if (entry.sim2real) return !!(entry.studio || entry.videoImitation);
  return !isTeleopScene(entry) || !!demoFor(name);
}

export function sheetPlayback(root) {
  return root.querySelector('.demo-playback:not([inert]), .studio-player:not([hidden])');
}

const stops = ['expanded', 'half', 'collapsed'];
const dragThreshold = 6;
const springRate = 19;
const projectTime = .18;
const headerTarget = '.mobile-sheet-header, [data-sheet-top] .notebook-toolbar';
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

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
  let gesture, positions, top, target = 'half', frame = 0, animation, suppressClick = false;
  let visibleCards = [], topCard, gripSpace, gripHeight, panelRadius;
  const insets = new WeakMap();
  const enabled = () => mobileWorkspace.matches && touchInput.matches;

  function syncHeader() {
    if (!enabled()) return;
    const bounds = panel.getBoundingClientRect();
    const collapsed = panel.hasAttribute('data-sheet-collapsed');
    const areas = visibleCards.map((card) => card.getBoundingClientRect());
    const viewportTop = anchor.getBoundingClientRect().top;
    const remainingScroll = panel.scrollHeight - panel.clientHeight - Math.max(0, panel.scrollTop);
    let growth = 0, active;
    for (const [i, card] of visibleCards.entries()) {
      const area = areas[i];
      const start = area.top - viewportTop + growth;
      const previous = insets.get(card) ?? 0;
      const inset = clamp(gripSpace - start / 2, 0, gripSpace);
      growth += inset - previous;
      if (inset !== previous) {
        insets.set(card, inset);
        card.style.setProperty('--sheet-card-space', `${inset}px`);
      }
      const end = area.bottom - viewportTop + growth;
      const insideViewportCorners = area.left > bounds.left + .5 || area.right < bounds.right - .5;
      if (insideViewportCorners && start < 0 && end > 0) card.style.setProperty('--sheet-top-cut', `${-start}px`);
      else card.style.removeProperty('--sheet-top-cut');
      const reveal = clamp(1 - start / gripSpace, 0, 1);
      if (end > 0 && reveal > 0) active = { card, i, start, end, reveal, growth };
    }

    const card = active?.card ?? (collapsed ? visibleCards[0] : undefined);
    if (topCard !== card) {
      topCard?.removeAttribute('data-sheet-top');
      card?.setAttribute('data-sheet-top', '');
      topCard = card;
    }
    if (!card) { header.hidden = true; return; }

    const { i = 0, start = 0, end = 0, reveal = 1, growth: shift = 0 } = active ?? {};
    const rect = areas[i];
    const next = areas[i + 1];
    const headerHeight = card.classList.contains('notebook-window') ? gripSpace : gripHeight;
    const nextCanReachHeader = next && next.top - viewportTop + shift <= remainingScroll + growth + gripSpace;
    const pinned = Math.max(0, start);
    const offset = collapsed ? 0 : nextCanReachHeader ? Math.min(pinned, end - headerHeight - panelRadius) : pinned;
    const progress = collapsed ? 1 : reveal;
    header.hidden = !collapsed && offset + headerHeight * progress <= 0;
    header.style.setProperty('--sheet-header-offset', `${offset}px`);
    header.style.setProperty('--sheet-top-cut', `${Math.max(0, -offset)}px`);
    header.style.setProperty('--sheet-grip-progress', progress);
    header.classList.toggle('is-over-content', start < 0);
    if (!header.hidden) {
      header.style.left = `${rect.left - bounds.left}px`;
      header.style.width = `${rect.width}px`;
    }
  }

  function paint(next) {
    if (top !== next) root.style.setProperty('--sheet-top', `${next}px`);
    top = next;
    root.dispatchEvent(new CustomEvent('sheetposition', { detail: { top, half: positions.half, collapsed: positions.collapsed } }));
  }

  function updateState(state, atRest) {
    const collapsed = state === 'collapsed';
    root.dataset.sheet = state;
    grip.setAttribute('aria-label', collapsed ? msg.mobile.expand : state === 'expanded' || !('expanded' in positions) ? msg.mobile.collapse : msg.mobile.expand);
    grip.setAttribute('aria-expanded', String(!collapsed));
    if (atRest && collapsed && panel.contains(document.activeElement)) grip.focus({ preventScroll: true });
    const hidden = atRest && collapsed;
    if (hidden !== panel.hasAttribute('data-sheet-collapsed')) {
      panel.toggleAttribute('data-sheet-collapsed', hidden);
      syncHeader();
    }
  }

  function render(now) {
    frame = 0;
    if (gesture?.dragging) { paint(gesture.top); return; }
    if (!animation) return;
    const { start, from, to, velocity } = animation;
    const elapsed = Math.max(0, (now - start) / 1000);
    const distance = from - to;
    const decay = Math.exp(-springRate * elapsed);
    const step = (velocity + springRate * distance) * elapsed;
    const offset = (distance + step) * decay;
    const speed = (velocity - springRate * step) * decay;
    if (Math.abs(offset) < .35 && Math.abs(speed) < 5 || elapsed > .65) {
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
    if (top === undefined || Math.abs(top - to) < .35 || immediate || motion.reduced()) {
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
    if (!mobileWorkspace.matches || !track.getClientRects().length) return;
    const style = getComputedStyle(panel);
    // The Create rail shares a row with a tab panel that scrolls independently.
    const tabbed = panel.classList.contains('cr-sidebar');
    visibleCards = [...panel.children].filter(card => card !== anchor && card.offsetHeight > 0 && !card.matches('[role="tablist"]'));
    const spacing = Math.max(0, visibleCards.length - 1) * (parseFloat(style.rowGap) || 0) + (parseFloat(style.paddingBottom) || 0);
    if (!enabled()) {
      const content = tabbed ? window.innerHeight : visibleCards.reduce((height, card) => height + card.offsetHeight, spacing);
      root.style.setProperty('--sheet-content-height', `${Math.ceil(content)}px`);
      return;
    }
    const expanded = track.offsetTop, collapsed = expanded + track.offsetHeight;
    gripSpace = parseFloat(style.getPropertyValue('--sheet-grip-space'));
    gripHeight = parseFloat(style.getPropertyValue('--sheet-grip-height'));
    panelRadius = parseFloat(style.getPropertyValue('--panel-radius'));
    syncHeader();
    const content = tabbed ? window.innerHeight : visibleCards.reduce((height, card) => height + card.offsetHeight - (insets.get(card) ?? 0), gripSpace + spacing);
    const height = window.innerHeight;
    const playback = sheetPlayback(root);
    const reserved = playback ? playback.offsetHeight + parseFloat(style.getPropertyValue('--sheet-playback-gap')) : 0;
    const half = clamp(Math.max(height * .46 + reserved, height - content), expanded, collapsed);
    const next = { half, collapsed };
    if (visibleCards.length && content >= height - expanded && half > expanded + 1) next.expanded = expanded;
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
      if (Math.abs(delta) < Math.abs(x - gesture.x) || (!gesture.fromHeader && delta < 0)) {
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
        syncHeader();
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
    const velocity = !cancel && time - last.time < 90 && duration > 0
      ? clamp((last.y - first.y) * 1000 / Math.max(16, duration), -3500, 3500) : 0;
    const travel = positions.collapsed - (positions.expanded ?? positions.half);
    const limit = travel * .34;
    const inBounds = releaseTop > (positions.expanded ?? positions.half) && releaseTop < positions.collapsed;
    const momentum = clamp(velocity * projectTime, -limit, limit);
    const projected = top + (inBounds ? momentum : 0);
    const nearest = stops.filter((state) => state in positions).reduce((best, state) =>
      Math.abs(positions[state] - projected) < Math.abs(positions[best] - projected) ? state : best);
    settle(cancel ? origin : nearest, velocity);
  }

  root.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !event.isPrimary || event.pointerType === 'mouse' || gesture || !enabled() || !event.target.closest(headerTarget)) return;
    suppressClick = false;
    start(event.clientX, event.clientY, event.pointerId, event.timeStamp, true);
    event.target.setPointerCapture(event.pointerId);
  });
  root.addEventListener('pointermove', (event) => {
    if (gesture?.fromHeader && gesture.id === event.pointerId) move(event.clientX, event.clientY, event.timeStamp);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    root.addEventListener(type, (event) => {
      if (!gesture?.fromHeader || gesture.id !== event.pointerId) return;
      const last = gesture.samples?.at(-1);
      if (type === 'pointerup' && event.clientY !== (last?.y ?? gesture.y)) move(event.clientX, event.clientY, event.timeStamp);
      finish(event.timeStamp, type !== 'pointerup');
    });
  }
  root.addEventListener('click', (event) => {
    if (suppressClick && event.detail && event.target.closest('.mobile-sheet-header, .mobile-sheet-panels')) {
      suppressClick = false;
      event.stopImmediatePropagation();
      event.preventDefault();
    }
  }, true);
  grip.addEventListener('click', (event) => {
    if (event.detail || !positions) return;
    settle(target === 'half' ? ('expanded' in positions ? 'expanded' : 'collapsed') : 'half');
  });
  grip.addEventListener('keydown', (event) => {
    if (!positions) return;
    const available = stops.filter((state) => state in positions);
    const index = available.indexOf(target);
    const next = { ArrowUp: available[index - 1], ArrowDown: available[index + 1], Home: available[0], End: 'collapsed' }[event.key];
    if (next) { event.preventDefault(); settle(next); }
  });

  function startScroll(event) {
    if (!enabled()) return;
    if (gesture?.fromHeader || event.target.closest(headerTarget)) return;
    if (event.touches.length !== 1) { finish(event.timeStamp, true); return; }
    if (panel.scrollTop > 1 || event.target.closest('input, select, textarea, [contenteditable], .cm-editor')) return;
    for (let element = event.target; element !== panel; element = element.parentElement) {
      if (element.scrollTop > 1 && /auto|scroll/.test(getComputedStyle(element).overflowY)) return;
    }
    suppressClick = false;
    const { clientX, clientY, identifier } = event.touches[0];
    start(clientX, clientY, identifier, event.timeStamp, false);
  }
  function moveScroll(event) {
    if (!gesture || gesture.fromHeader) return;
    const touch = [...event.changedTouches].find(({ identifier }) => identifier === gesture.id);
    if (!touch) return;
    if (!event.cancelable || panel.scrollTop > 1) { finish(event.timeStamp, true); return; }
    if (move(touch.clientX, touch.clientY, event.timeStamp)) event.preventDefault();
  }
  function endScroll(event) {
    if (gesture && !gesture.fromHeader && [...event.changedTouches].some(({ identifier }) => identifier === gesture.id)) finish(event.timeStamp, event.type === 'touchcancel');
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

  function clearPanelStyles() {
    panel.removeAttribute('data-sheet-collapsed');
    topCard?.removeAttribute('data-sheet-top');
    topCard = null;
    for (const card of panel.children) {
      card.style.removeProperty('--sheet-card-space');
      card.style.removeProperty('--sheet-top-cut');
      insets.delete(card);
    }
  }

  const reset = () => {
    gesture = animation = null;
    target = 'half';
    suppressClick = false;
    root.classList.remove('is-sheet-dragging');
    if (enabled()) panel.addEventListener('touchmove', moveScroll, { passive: false });
    else {
      panel.removeEventListener('touchmove', moveScroll);
      delete root.dataset.sheet;
      root.style.removeProperty('--sheet-top');
      clearPanelStyles();
      positions = top = undefined;
      measure();
      return;
    }
    root.dataset.sheet = target;
    panel.removeAttribute('data-sheet-collapsed');
    measure();
    settle(target, 0, true);
  };
  function setPanel(next) {
    panel.removeEventListener('scroll', syncHeader);
    panel.removeEventListener('touchstart', startScroll);
    panel.removeEventListener('touchmove', moveScroll);
    panel.removeEventListener('touchend', endScroll);
    panel.removeEventListener('touchcancel', endScroll);
    for (const card of panel.children) cards.unobserve(card);
    children.disconnect();
    clearPanelStyles();
    panel = next;
    panel.prepend(anchor);
    grip.setAttribute('aria-controls', panel.id);
    panel.addEventListener('scroll', syncHeader, { passive: true });
    panel.addEventListener('touchstart', startScroll, { passive: true });
    panel.addEventListener('touchend', endScroll, { passive: true });
    panel.addEventListener('touchcancel', endScroll, { passive: true });
    for (const card of panel.children) cards.observe(card, { box: 'border-box' });
    children.observe(panel, { childList: true });
    reset();
  }
  mobileWorkspace.addEventListener('change', reset);
  touchInput.addEventListener('change', reset);
  setPanel(sidebar);
  return { reset, measure, setPanel, track };
}
