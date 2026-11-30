export function createNotebookFollow(container, toolbar) {
  const pending = [], visited = new Set();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let active = false, finished = false, frame = null, motion = null;

  function cancel() {
    active = false;
    cancelAnimationFrame(frame);
    frame = motion = null;
    pending.length = 0;
    visited.clear();
    container.classList.remove('is-notebook-following');
  }
  function target(row) {
    const top = row.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
    const padding = parseFloat(getComputedStyle(container).scrollPaddingTop) || 0;
    return Math.max(0, Math.min(top - toolbar.offsetHeight - padding - 14, container.scrollHeight - container.clientHeight));
  }
  function advance(now) {
    frame = null;
    if (!active) return;
    if (!motion) {
      const row = pending.shift();
      if (!row) { if (finished) cancel(); return; }
      const from = container.scrollTop, distance = Math.abs(target(row) - from);
      motion = { row, from, started: now, duration: reducedMotion.matches ? 0 : Math.min(420, 220 + distance * 0.1) };
    }
    const t = motion.duration ? Math.min(1, (now - motion.started) / motion.duration) : 1;
    container.scrollTo({ top: motion.from + (target(motion.row) - motion.from) * t * t * (3 - 2 * t), behavior: 'instant' });
    if (t === 1) motion = null;
    if (motion || pending.length) frame = requestAnimationFrame(advance);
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
  for (const type of ['wheel', 'pointerdown', 'touchstart']) container.addEventListener(type, cancel, options);
  window.addEventListener('keydown', keydown);
  return {
    start() { cancel(); active = true; finished = false; container.classList.add('is-notebook-following'); },
    visit,
    finish() { finished = true; if (!motion && !pending.length) cancel(); },
    cancel,
    dispose() {
      cancel();
      for (const type of ['wheel', 'pointerdown', 'touchstart']) container.removeEventListener(type, cancel, options);
      window.removeEventListener('keydown', keydown);
    },
  };
}
