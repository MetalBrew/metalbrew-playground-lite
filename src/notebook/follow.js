import { motion } from '../ui/lite-motion.js';
export function createNotebookFollow(container) {
  const pending = [],
    visited = new Set();
  let active = false,
    finished = false,
    frame = null,
    scroll = null;

  function cancel() {
    active = false;
    cancelAnimationFrame(frame);
    frame = scroll = null;
    pending.length = 0;
    visited.clear();
    container.classList.remove('is-notebook-following');
  }
  function target(row) {
    const top = row.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
    const padding = parseFloat(getComputedStyle(container).scrollPaddingTop) || 0;
    return Math.max(0, Math.min(top - padding - 14, container.scrollHeight - container.clientHeight));
  }
  function advance(now) {
    frame = null;
    if (!active) return;
    if (!scroll) {
      const row = pending.shift();
      if (!row) {
        if (finished) cancel();
        return;
      }
      const from = container.scrollTop,
        distance = Math.abs(target(row) - from);
      scroll = {
        row,
        from,
        started: now,
        duration: motion.reduced() ? 0 : Math.min(420, 220 + distance * 0.1),
      };
    }
    const t = scroll.duration ? Math.min(1, (now - scroll.started) / scroll.duration) : 1;
    container.scrollTo({
      top: scroll.from + (target(scroll.row) - scroll.from) * t * t * (3 - 2 * t),
      behavior: 'instant',
    });
    if (t === 1) scroll = null;
    if (scroll || pending.length) frame = requestAnimationFrame(advance);
    else if (finished) cancel();
  }
  function visit(row) {
    if (!active || !row || visited.has(row)) return;
    visited.add(row);
    pending.push(row);
    if (frame === null) frame = requestAnimationFrame(advance);
  }
  function keydown(event) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target.closest('input,textarea,select,[contenteditable="true"]')) return;
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) cancel();
  }
  const options = { capture: true, passive: true };
  for (const type of ['wheel', 'pointerdown', 'touchstart'])
    container.addEventListener(type, cancel, options);
  window.addEventListener('keydown', keydown);
  return {
    start() {
      cancel();
      active = true;
      finished = false;
      container.classList.add('is-notebook-following');
    },
    visit,
    finish() {
      finished = true;
      if (!scroll && !pending.length) cancel();
    },
    cancel,
    dispose() {
      cancel();
      for (const type of ['wheel', 'pointerdown', 'touchstart'])
        container.removeEventListener(type, cancel, options);
      window.removeEventListener('keydown', keydown);
    },
  };
}
