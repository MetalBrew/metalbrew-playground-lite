import { motion } from './lite-motion.js';

const rowAnimations = new WeakMap();

export const blurLayers = '<span></span><span></span><span></span>';

export function edgeViewport(className, content, { blur = true } = {}) {
  if (!blur) return `<div class="edge-viewport edge-mask ${className}">${content}</div>`;
  return `<div class="edge-viewport ${className}">${content}<span class="edge-top" aria-hidden="true">${blurLayers}</span><span class="edge-bottom" aria-hidden="true">${blurLayers}</span></div>`;
}

function updateScrollEdges(list) {
  const max = list.scrollHeight - list.clientHeight;
  const top = Math.max(0, list.scrollTop);
  const viewport = list.parentElement;
  const reach = Math.min(top, 22) + 'px',
    tail = Math.min(Math.max(0, max - top), 30) + 'px';
  if (viewport.style.getPropertyValue('--edge-reach') !== reach) {
    viewport.classList.toggle('at-start', !top);
    viewport.style.setProperty('--edge-reach', reach);
  }
  if (viewport.style.getPropertyValue('--edge-tail') !== tail)
    viewport.style.setProperty('--edge-tail', tail);
}

export function observeScrollEdges(list, heading) {
  let frame;
  const schedule = () => {
    frame ??= requestAnimationFrame(() => {
      frame = undefined;
      updateScrollEdges(list);
    });
  };
  const resize = new ResizeObserver((entries) => {
    if (heading && entries.some((entry) => entry.target === heading)) {
      list.parentElement.style.setProperty('--edge-overlap', heading.offsetHeight + 'px');
    }
    schedule();
  });
  if (heading) resize.observe(heading, { box: 'border-box' });
  const contents = new MutationObserver((records) => {
    for (const { addedNodes, removedNodes } of records) {
      for (const node of removedNodes) if (node.nodeType === 1) resize.unobserve(node);
      for (const node of addedNodes) if (node.nodeType === 1) resize.observe(node, { box: 'border-box' });
    }
    schedule();
  });
  resize.observe(list);
  for (const child of list.children) resize.observe(child, { box: 'border-box' });
  contents.observe(list, { childList: true });
  const scroll = () => updateScrollEdges(list);
  list.addEventListener('scroll', scroll, { passive: true });
  schedule();
  return () => {
    cancelAnimationFrame(frame);
    list.removeEventListener('scroll', scroll);
    contents.disconnect();
    resize.disconnect();
  };
}

export function updateKeyedList(list, rows, items, keyFor, render, axis = 'y') {
  const position = axis === 'x' ? 'offsetLeft' : 'offsetTop';
  const animated = !motion.reduced();
  const offsets = animated ? new Map([...rows.values()].map((row) => [row, row[position]])) : null;
  const next = new Map(
    items.map((item) => {
      const key = keyFor(item);
      return [key, render(item, rows.get(key))];
    }),
  );
  for (const [key, row] of rows) if (next.get(key) !== row) row.remove();

  const focused = list.contains(document.activeElement) ? document.activeElement : null;
  let cursor = list.firstElementChild;
  rows.clear();
  for (const [key, row] of next) {
    if (row !== cursor) {
      if (row.parentNode === list && list.isConnected && list.moveBefore) list.moveBefore(row, cursor);
      else list.insertBefore(row, cursor);
    }
    cursor = row.nextElementSibling;
    rows.set(key, row);
  }
  if (focused?.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });

  if (!offsets) return;
  const positions = [...rows.values()].map((row) => [row, offsets.get(row), row[position]]);
  for (const [row, before, after] of positions) {
    if (before === after) continue;
    rowAnimations.get(row)?.cancel();
    const shift = (before === undefined ? 6 : before - after) + 'px';
    const animation = row.animate(
      [
        { opacity: before === undefined ? 0 : 1, translate: axis === 'x' ? shift + ' 0' : '0 ' + shift },
        { opacity: 1, translate: '0 0' },
      ],
      motion.panel,
    );
    rowAnimations.set(row, animation);
    const clear = () => {
      if (rowAnimations.get(row) === animation) rowAnimations.delete(row);
    };
    void animation.finished.then(clear, clear);
  }
}

export function horizontalWheel(list) {
  return smoothWheel(list, 'x');
}

// Share one moving destination between wheel input and live list updates.
function scrollMotion(list, axis) {
  const offset = axis === 'x' ? 'scrollLeft' : 'scrollTop';
  const size = axis === 'x' ? 'clientWidth' : 'clientHeight';
  const extent = axis === 'x' ? 'scrollWidth' : 'scrollHeight';
  let frame, target, position, applied, time;
  function step(now) {
    frame = null;
    if (!list.isConnected || list.scrollLeft !== applied) return;
    const remaining = (target - position) * Math.exp(-Math.max(0, now - time) / 55);
    time = now;
    if (Math.abs(remaining) < 0.5) {
      list.scrollLeft = target;
      return;
    }
    position = target - remaining;
    list.scrollLeft = position;
    applied = list.scrollLeft;
    frame = requestAnimationFrame(step);
  }
  function move(to, instant = false) {
    const current = list[offset];
    target = Math.max(0, Math.min(list[extent] - list[size], to));
    if (instant || motion.reduced() || target === current) {
      cancelAnimationFrame(frame);
      frame = null;
      list[offset] = target;
    } else {
      if (!frame || applied !== current) {
        time = performance.now();
        applied = position = current;
      }
      frame ??= requestAnimationFrame(step);
    }
  }
  function by(delta) {
    const current = list[offset];
    const continuing = frame && current === applied && (target - current) * delta > 0;
    const requested = (continuing ? target : current) + delta;
    move(requested);
    return { rest: requested - target, moved: current !== target };
  }
  return { move, by };
}

const parentMotions = new WeakMap();

export function smoothWheel(list, axis = 'y', chain) {
  const { move, by } = scrollMotion(list, axis);
  const size = axis === 'x' ? 'clientWidth' : 'clientHeight';
  list.addEventListener(
    'wheel',
    (event) => {
      if (event.deltaX || event.ctrlKey || !event.deltaY) return;
      const left = list.scrollLeft,
        max = list.scrollWidth - list.clientWidth;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? list.clientWidth : 1;
      const delta = event.deltaY * unit;
      const { rest, moved } = by(delta);
      // Use the pending destination, so rapid wheel events chain before the animation settles.
      const parent = rest && chain && list.closest(chain);
      if (parent) {
        if (!parentMotions.has(parent)) parentMotions.set(parent, scrollMotion(parent, axis));
        parentMotions.get(parent).by(rest);
      }
      if (parent || moved) event.preventDefault();
    },
    { passive: false },
  );
}

export function horizontalList(box, className, { autoFollow = false, fade = 24, blur = false } = {}) {
  box.insertAdjacentHTML('beforeend', edgeViewport('edge-horizontal', '<div><div></div></div>', { blur }));
  const viewport = box.lastElementChild;
  const list = viewport.firstElementChild,
    track = list.firstElementChild;
  track.className = className;
  let follow = autoFollow;
  function edges() {
    const reach = Math.min(fade, list.clientWidth / 2);
    const remaining = list.scrollWidth - list.clientWidth - list.scrollLeft;
    viewport.style.setProperty('--edge-left', Math.min(reach, Math.max(0, list.scrollLeft)) + 'px');
    viewport.style.setProperty('--edge-right', Math.min(reach, Math.max(0, remaining)) + 'px');
  }
  horizontalWheel(list);
  list.addEventListener('scroll', edges, { passive: true });
  const resize = new ResizeObserver(() => {
    if (!list.clientWidth) return;
    if (follow) {
      list.scrollTo({ left: list.scrollWidth, behavior: motion.reduced() ? 'instant' : 'smooth' });
      follow = false;
    }
    edges();
  });
  resize.observe(list);
  resize.observe(track);
  return {
    track,
    append(item) {
      follow = autoFollow;
      track.append(item);
    },
  };
}
