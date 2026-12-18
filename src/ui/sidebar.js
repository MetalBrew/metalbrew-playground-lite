import { sheetPlayback } from './mobile-layout.js';
import { msg } from '../locales/index.js';
export function anchorSidebarBottom(sidebar) {
  const maxScroll = () => sidebar.scrollHeight - sidebar.clientHeight;
  let previousMax = maxScroll(), pinned = false;
  const atBottom = (max) => max > 1 && Math.abs(max - sidebar.scrollTop) <= 1;
  function setPinned(value) {
    pinned = value && !sidebar.classList.contains('is-notebook-following');
    sidebar.classList.toggle('is-bottom-anchored', pinned);
  }
  function resize() {
    const max = maxScroll();
    if (pinned && max > 1 && !sidebar.classList.contains('is-notebook-following')) sidebar.scrollTop = max;
    previousMax = max;
    setPinned(atBottom(max));
  }
  sidebar.addEventListener('scroll', () => {
    const max = maxScroll();
    setPinned(atBottom(max) || pinned && max > 1 && max !== previousMax && atBottom(previousMax));
  }, { passive: true });
  const observer = new ResizeObserver(resize);
  observer.observe(sidebar);
  for (const card of sidebar.children) observer.observe(card, { box: 'border-box' });
  new MutationObserver((records) => {
    for (const { addedNodes, removedNodes } of records) {
      for (const card of removedNodes) if (card.nodeType === 1) observer.unobserve(card);
      for (const card of addedNodes) if (card.nodeType === 1) observer.observe(card, { box: 'border-box' });
    }
    resize();
  }).observe(sidebar, { childList: true });
  return () => setPinned(false);
}

export function createResizeHandle(root, measure, apply, { label, reverse = false, signal, isUnavailable = () => root.inert } = {}) {
  const handle = document.createElement('div');
  handle.className = 'sidebar-resize';
  handle.tabIndex = 0;
  handle.setAttribute('role', 'separator');
  handle.innerHTML = '<span class="sidebar-resize-grip"><i class="resize-arrow-left"></i><i class="resize-arrow-right"></i></span>';
  root.append(handle);
  let drag = null, frame = null, pointer = null;
  const geometry = () => measure(pointer);
  function sync() {
    frame = null;
    const { horizontal, size, length, left, top, marker, minimum, maximum } = geometry();
    handle.style.left = `${left}px`;
    handle.style.top = `${top}px`;
    handle.style.height = `${length}px`;
    handle.style.setProperty('--resize-y', `${Math.max(12, Math.min(length - 12, marker))}px`);
    handle.classList.toggle('at-minimum', reverse ? size >= maximum - 1 : size <= minimum + 1);
    handle.classList.toggle('at-maximum', reverse ? size <= minimum + 1 : size >= maximum - 1);
    handle.classList.toggle('is-unavailable', isUnavailable());
    handle.setAttribute('aria-orientation', horizontal ? 'horizontal' : 'vertical');
    handle.setAttribute('aria-label', label ?? (horizontal ? msg.sidebar.resizeBottom : msg.sidebar.resizeRight));
    handle.setAttribute('aria-valuemin', String(Math.round(minimum)));
    handle.setAttribute('aria-valuemax', String(Math.round(maximum)));
    handle.setAttribute('aria-valuenow', String(Math.round(size)));
  }
  function schedule() { if (frame === null) frame = requestAnimationFrame(sync); }
  function resize(value) {
    const { horizontal, minimum, maximum } = geometry();
    apply(Math.max(minimum, Math.min(maximum, value)), horizontal);
    schedule();
  }
  function stop() {
    if (!drag) return;
    const id = drag.id;
    drag = null;
    if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
    handle.classList.remove('is-dragging');
    document.body.classList.remove('is-resizing-sidebar');
  }
  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || isUnavailable()) return;
    event.preventDefault(); event.stopPropagation();
    const { horizontal, size } = geometry();
    drag = { id: event.pointerId, size, horizontal, start: horizontal ? event.clientY : event.clientX };
    pointer = { x: event.clientX, y: event.clientY };
    handle.setPointerCapture(event.pointerId);
    handle.classList.add('is-dragging');
    document.body.classList.add('is-resizing-sidebar');
    schedule();
  });
  handle.addEventListener('pointermove', (event) => {
    pointer = { x: event.clientX, y: event.clientY };
    if (drag?.id === event.pointerId) resize(drag.size + (reverse ? -1 : 1) * (drag.start - (drag.horizontal ? event.clientY : event.clientX)));
    schedule();
  });
  handle.addEventListener('pointerenter', (event) => { pointer = { x: event.clientX, y: event.clientY }; schedule(); });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(type, stop);
  window.addEventListener('blur', stop, { signal });
  handle.addEventListener('keydown', (event) => {
    if (isUnavailable()) return;
    const { horizontal, minimum, maximum, size } = geometry();
    const increment = horizontal ? 'ArrowUp' : reverse ? 'ArrowRight' : 'ArrowLeft', decrement = horizontal ? 'ArrowDown' : reverse ? 'ArrowLeft' : 'ArrowRight';
    if (![increment, decrement, 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    resize(event.key === 'Home' ? minimum : event.key === 'End' ? maximum : size + (event.key === increment ? 1 : -1) * (event.shiftKey ? 50 : 16));
  });
  window.addEventListener('resize', schedule, { signal });
  signal?.addEventListener('abort', () => { stop(); cancelAnimationFrame(frame); }, { once: true });
  schedule();
  return { handle, schedule, stop, horizontal: () => drag?.horizontal };
}

export function createSidebarResize(root, sidebar, sheetTrack) {
  let panel = sidebar, demoViewport = null;
  const isHorizontal = () => sheetTrack && document.body.classList.contains('mobile-workspace');
  const isUnavailable = () => panel.classList.contains('demo-loading') || sidebar.inert && panel === sidebar;

  function geometry(pointer) {
    const horizontal = isHorizontal();
    if (horizontal) {
      const viewport = demoViewport ?? sidebar;
      const box = viewport.getBoundingClientRect();
      const playback = sheetPlayback(root);
      const top = viewport.offsetTop;
      const reserved = playback ? top - playback.offsetTop : 0;
      const style = getComputedStyle(root);
      const offset = parseFloat(style.getPropertyValue('--sheet-resize-offset'));
      const maximum = window.innerHeight - sheetTrack.offsetTop + reserved;
      const minimum = maximum - sheetTrack.offsetHeight;
      return { horizontal, minimum, maximum, size: box.height + reserved, length: box.width,
        left: box.left + box.width / 2 - 12, top: top - offset - box.width / 2,
        marker: pointer ? box.right - pointer.x : box.width / 2 };
    }
    const box = panel === sidebar
      ? { left: panel.offsetLeft, top: panel.offsetTop, width: panel.offsetWidth, right: panel.offsetLeft + panel.offsetWidth, height: panel.offsetHeight }
      : panel.getBoundingClientRect();
    const catalog = root.querySelector('.left-panels');
    const style = getComputedStyle(panel);
    const minimum = parseFloat(style.getPropertyValue('--right-sidebar-min'));
    const sceneWidth = parseFloat(style.getPropertyValue('--scene-min-width')) || 120;
    const maximum = Math.max(minimum, Math.min(760, box.right - catalog.offsetLeft - catalog.offsetWidth - sceneWidth));
    const length = panel === sidebar ? box.height : Math.max(0, sidebar.getBoundingClientRect().bottom - box.top);
    const rail = panel.querySelector(':scope > .cr-nav');
    const extension = panel.querySelector('.cr-extension')?.offsetWidth ?? 0;
    return { horizontal, minimum, maximum: Math.max(minimum, maximum - extension), size: box.width - extension, length, left: rail ? box.left + rail.offsetWidth : box.left - 26, top: box.top,
      marker: pointer ? pointer.y - box.top : length / 2 };
  }
  const { stop, schedule, horizontal } = createResizeHandle(root, geometry, (value, horizontal) => {
    const size = `${value}px`;
    if (horizontal) root.style.setProperty('--sheet-resized-height', size);
    else {
      if (panel === sidebar) panel.style.setProperty('--resized-width', size);
      else panel.style.width = size;
      panel.style.minWidth = '0';
    }
  }, { isUnavailable });
  const observer = new ResizeObserver(schedule);
  observer.observe(panel);
  if (sheetTrack) observer.observe(sheetTrack, { box: 'border-box' });
  new MutationObserver(() => {
    if (isUnavailable() || horizontal() !== isHorizontal() || document.body.matches('.is-loading,.is-switching,.touch-workspace')) stop();
    schedule();
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  new MutationObserver(schedule).observe(sidebar, { attributes: true, attributeFilter: ['inert'], childList: true });
  return {
    setPanel(value) {
      stop();
      observer.unobserve(panel);
      if (demoViewport) observer.unobserve(demoViewport);
      panel = value;
      demoViewport = panel === sidebar ? null : panel.parentElement;
      observer.observe(panel);
      if (demoViewport) observer.observe(demoViewport);
      schedule();
    },
    reset() {
      stop();
      sidebar.style.removeProperty('--resized-width'); sidebar.style.removeProperty('min-width');
      if (panel !== sidebar) { panel.style.removeProperty('width'); panel.style.removeProperty('min-width'); }
      schedule();
    },
    refresh: schedule,
  };
}
