import { motion } from './lite-motion.js';

const rowAnimations = new WeakMap();

// Keep the blur fixed at the viewport edges, outside the scrolling content.
export function edgeViewport(className, content) {
  return `<div class="edge-viewport ${className}">${content}<span class="edge-top" aria-hidden="true"></span><span class="edge-bottom" aria-hidden="true"></span></div>`;
}

function updateScrollEdges(list) {
  const max = list.scrollHeight - list.clientHeight;
  // Extend the fade only as rows move under the heading. The first row starts fully clear.
  const top = Math.max(0, list.scrollTop);
  const viewport = list.parentElement;
  const reach = Math.min(top, 14) + 'px', tail = Math.min(Math.max(0, max - top), 30) + 'px';
  if (viewport.style.getPropertyValue('--edge-reach') !== reach) viewport.style.setProperty('--edge-reach', reach);
  if (viewport.style.getPropertyValue('--edge-tail') !== tail) viewport.style.setProperty('--edge-tail', tail);
}

export function observeScrollEdges(list) {
  let frame;
  const schedule = () => {
    frame ??= requestAnimationFrame(() => { frame = undefined; updateScrollEdges(list); });
  };
  const resize = new ResizeObserver(schedule);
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
  list.addEventListener('scroll', schedule, { passive: true });
  schedule();
  return () => {
    cancelAnimationFrame(frame);
    list.removeEventListener('scroll', schedule);
    contents.disconnect();
    resize.disconnect();
  };
}

export function updateKeyedList(list, rows, items, keyFor, render) {
  const animated = !motion.reduced();
  const offsets = animated ? new Map([...rows.values()].map((row) => [row, row.offsetTop])) : null;
  const next = new Map(items.map((item) => {
    const key = keyFor(item);
    return [key, render(item, rows.get(key))];
  }));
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
  const positions = [...rows.values()].map((row) => [row, offsets.get(row), row.offsetTop]);
  for (const [row, before, after] of positions) {
    if (before === after) continue;
    rowAnimations.get(row)?.cancel();
    const animation = row.animate([{ opacity: before === undefined ? 0 : 1, translate: `0 ${before === undefined ? 6 : before - after}px` }, { opacity: 1, translate: '0 0' }], motion.panel);
    rowAnimations.set(row, animation);
    const clear = () => { if (rowAnimations.get(row) === animation) rowAnimations.delete(row); };
    void animation.finished.then(clear, clear);
  }
}
