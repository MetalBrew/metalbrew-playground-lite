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

export function createSidebarResize(root, sidebar) {
  const handle = document.createElement('div');
  handle.className = 'sidebar-resize';
  handle.tabIndex = 0;
  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-orientation', 'vertical');
  handle.setAttribute('aria-label', '调整右侧栏宽度');
  handle.innerHTML = '<span class="sidebar-resize-grip"><i class="resize-arrow-left"></i><i class="resize-arrow-right"></i></span>';
  root.append(handle);
  let panel = sidebar, defaultWidth = panel.clientWidth, drag = null, frame = null, pointerY = null;

  function limits() {
    const box = panel.getBoundingClientRect(), catalog = root.querySelector('.catalog').getBoundingClientRect();
    const minimum = Math.min(defaultWidth, document.body.classList.contains('is-authoring') ? 360 : 280, innerWidth * 0.7);
    const maximum = Math.max(minimum, Math.min(760, innerWidth * 0.65, box.right - catalog.right - 120));
    return { minimum, maximum };
  }
  function sync() {
    frame = null;
    const box = panel.getBoundingClientRect(), base = sidebar.getBoundingClientRect(), { minimum, maximum } = limits();
    const height = Math.max(0, (panel === sidebar ? box.bottom : base.bottom) - box.top);
    handle.style.left = `${box.left - 26}px`;
    handle.style.top = `${box.top}px`;
    handle.style.height = `${height}px`;
    handle.style.setProperty('--resize-y', `${Math.max(12, Math.min(height - 12, pointerY === null ? height / 2 : pointerY - box.top))}px`);
    handle.classList.toggle('at-minimum', box.width <= minimum + 1);
    handle.classList.toggle('at-maximum', box.width >= maximum - 1);
    handle.classList.toggle('is-unavailable', panel.classList.contains('demo-loading') || sidebar.inert && panel === sidebar);
    handle.setAttribute('aria-valuemin', String(Math.round(minimum)));
    handle.setAttribute('aria-valuemax', String(Math.round(maximum)));
    handle.setAttribute('aria-valuenow', String(Math.round(box.width)));
  }
  function schedule() { if (frame === null) frame = requestAnimationFrame(sync); }
  function width(value) {
    const { minimum, maximum } = limits();
    panel.style.width = `${Math.max(minimum, Math.min(maximum, value))}px`;
    panel.style.minWidth = '0';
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
    if (event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    drag = { id: event.pointerId, x: event.clientX, width: panel.getBoundingClientRect().width };
    pointerY = event.clientY;
    handle.setPointerCapture(event.pointerId);
    handle.classList.add('is-dragging');
    document.body.classList.add('is-resizing-sidebar');
    schedule();
  });
  handle.addEventListener('pointermove', (event) => {
    pointerY = event.clientY;
    if (drag) width(drag.width + drag.x - event.clientX);
    schedule();
  });
  handle.addEventListener('pointerenter', (event) => { pointerY = event.clientY; schedule(); });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(type, stop);
  window.addEventListener('blur', stop);
  handle.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const { minimum, maximum } = limits();
    width(event.key === 'Home' ? minimum : event.key === 'End' ? maximum : panel.clientWidth + (event.key === 'ArrowLeft' ? 1 : -1) * (event.shiftKey ? 50 : 16));
  });
  const observer = new ResizeObserver(schedule);
  observer.observe(panel);
  window.addEventListener('resize', () => { if (panel.style.width) width(panel.clientWidth); else defaultWidth = panel.clientWidth; schedule(); });
  new MutationObserver(() => { if (sidebar.inert && panel === sidebar || document.body.matches('.is-loading,.is-switching')) stop(); schedule(); }).observe(document.body, { attributes: true, attributeFilter: ['class'], subtree: false });
  new MutationObserver(schedule).observe(sidebar, { attributes: true, attributeFilter: ['inert'] });
  schedule();
  return {
    setPanel(value) {
      stop(); observer.unobserve(panel); panel = value; defaultWidth = panel.clientWidth; observer.observe(panel); schedule();
    },
    reset() {
      stop();
      sidebar.style.removeProperty('width'); sidebar.style.removeProperty('min-width');
      if (panel !== sidebar) { panel.style.removeProperty('width'); panel.style.removeProperty('min-width'); }
      defaultWidth = panel.clientWidth;
      schedule();
    },
    refresh: schedule,
  };
}
