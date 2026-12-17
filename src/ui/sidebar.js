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

export function createSidebarResize(root, sidebar, sheetTrack) {
  const handle = document.createElement('div');
  handle.className = 'sidebar-resize';
  handle.tabIndex = 0;
  handle.setAttribute('role', 'separator');
  handle.innerHTML = '<span class="sidebar-resize-grip"><i class="resize-arrow-left"></i><i class="resize-arrow-right"></i></span>';
  root.append(handle);
  let panel = sidebar, demoViewport = null, drag = null, frame = null, pointer = null;
  const isHorizontal = () => sheetTrack && document.body.classList.contains('mobile-workspace');
  const isUnavailable = () => panel.classList.contains('demo-loading') || sidebar.inert && panel === sidebar;

  function geometry() {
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
    const box = panel.getBoundingClientRect(), base = sidebar.getBoundingClientRect();
    const catalog = root.querySelector('.catalog').getBoundingClientRect();
    const minimum = parseFloat(getComputedStyle(panel).getPropertyValue('--right-sidebar-min'));
    const maximum = Math.max(minimum, Math.min(760, box.right - catalog.right - 120));
    const length = Math.max(0, (panel === sidebar ? box.bottom : base.bottom) - box.top);
    return { horizontal, minimum, maximum, size: box.width, length, left: box.left - 26, top: box.top,
      marker: pointer ? pointer.y - box.top : length / 2 };
  }
  function sync() {
    frame = null;
    const { horizontal, size, length, left, top, marker, minimum, maximum } = geometry();
    handle.style.left = `${left}px`;
    handle.style.top = `${top}px`;
    handle.style.height = `${length}px`;
    handle.style.setProperty('--resize-y', `${Math.max(12, Math.min(length - 12, marker))}px`);
    handle.classList.toggle('at-minimum', size <= minimum + 1);
    handle.classList.toggle('at-maximum', size >= maximum - 1);
    handle.classList.toggle('is-unavailable', isUnavailable());
    handle.setAttribute('aria-orientation', horizontal ? 'horizontal' : 'vertical');
    handle.setAttribute('aria-label', horizontal ? msg.sidebar.resizeBottom : msg.sidebar.resizeRight);
    handle.setAttribute('aria-valuemin', String(Math.round(minimum)));
    handle.setAttribute('aria-valuemax', String(Math.round(maximum)));
    handle.setAttribute('aria-valuenow', String(Math.round(size)));
  }
  function schedule() { if (frame === null) frame = requestAnimationFrame(sync); }
  function resize(value) {
    const { horizontal, minimum, maximum } = geometry();
    const size = `${Math.max(minimum, Math.min(maximum, value))}px`;
    if (horizontal) root.style.setProperty('--sheet-resized-height', size);
    else {
      panel.style.width = size;
      panel.style.minWidth = '0';
    }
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
    if (drag?.id === event.pointerId) resize(drag.size + drag.start - (drag.horizontal ? event.clientY : event.clientX));
    schedule();
  });
  handle.addEventListener('pointerenter', (event) => { pointer = { x: event.clientX, y: event.clientY }; schedule(); });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(type, stop);
  window.addEventListener('blur', stop);
  handle.addEventListener('keydown', (event) => {
    if (isUnavailable()) return;
    const { horizontal, minimum, maximum, size } = geometry();
    const increment = horizontal ? 'ArrowUp' : 'ArrowLeft', decrement = horizontal ? 'ArrowDown' : 'ArrowRight';
    if (![increment, decrement, 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    resize(event.key === 'Home' ? minimum : event.key === 'End' ? maximum : size + (event.key === increment ? 1 : -1) * (event.shiftKey ? 50 : 16));
  });
  const observer = new ResizeObserver(schedule);
  observer.observe(panel);
  if (sheetTrack) observer.observe(sheetTrack, { box: 'border-box' });
  window.addEventListener('resize', schedule);
  new MutationObserver(() => { if (isUnavailable() || drag && (drag.horizontal !== isHorizontal() || document.body.matches('.is-loading,.is-switching,.touch-workspace'))) stop(); schedule(); }).observe(document.body, { attributes: true, attributeFilter: ['class'], subtree: false });
  new MutationObserver(schedule).observe(sidebar, { attributes: true, attributeFilter: ['inert'] });
  schedule();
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
      sidebar.style.removeProperty('width'); sidebar.style.removeProperty('min-width');
      if (panel !== sidebar) { panel.style.removeProperty('width'); panel.style.removeProperty('min-width'); }
      schedule();
    },
    refresh: schedule,
  };
}
