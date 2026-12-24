import { createCatalogMotion } from './catalog-motion.js';
import { msg } from '../locales/index.js';
export function anchorSidebarBottom(sidebar) {
  const maxScroll = () => sidebar.scrollHeight - sidebar.clientHeight;
  let previousMax = maxScroll(),
    pinned = false;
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
  sidebar.addEventListener(
    'scroll',
    () => {
      const max = maxScroll();
      setPinned(atBottom(max) || (pinned && max > 1 && max !== previousMax && atBottom(previousMax)));
    },
    { passive: true },
  );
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

export function createResizeHandle(
  root,
  measure,
  apply,
  { label = msg.sidebar.resizeRight, signal, fromLeft = false, isUnavailable = () => root.inert } = {},
) {
  const handle = document.createElement('div');
  handle.className = 'sidebar-resize';
  handle.tabIndex = 0;
  handle.setAttribute('role', 'separator');
  handle.innerHTML =
    '<span class="sidebar-resize-grip"><i class="resize-arrow-left"></i><i class="resize-arrow-right"></i></span>';
  root.append(handle);
  let drag = null,
    frame = null,
    pointer = null;
  const geometry = () => measure(pointer);
  function sync() {
    frame = null;
    const { size, length, left, top, marker, minimum, maximum } = geometry();
    handle.style.left = `${left}px`;
    handle.style.top = `${top}px`;
    handle.style.height = `${length}px`;
    handle.style.setProperty('--resize-y', `${Math.max(12, Math.min(length - 12, marker))}px`);
    handle.classList.toggle('at-minimum', size <= minimum + 1);
    handle.classList.toggle('at-maximum', size >= maximum - 1);
    const unavailable = isUnavailable();
    handle.classList.toggle('is-unavailable', unavailable);
    handle.tabIndex = unavailable ? -1 : 0;
    handle.setAttribute('aria-orientation', 'vertical');
    handle.setAttribute('aria-label', label);
    handle.setAttribute('aria-valuemin', String(Math.round(minimum)));
    handle.setAttribute('aria-valuemax', String(Math.round(maximum)));
    handle.setAttribute('aria-valuenow', String(Math.round(size)));
  }
  function schedule() {
    if (frame === null) frame = requestAnimationFrame(sync);
  }
  function resize(value) {
    const { minimum, maximum } = geometry();
    apply(Math.max(minimum, Math.min(maximum, value)));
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
    event.preventDefault();
    event.stopPropagation();
    const { size } = geometry();
    drag = { id: event.pointerId, size, start: event.clientX };
    pointer = { x: event.clientX, y: event.clientY };
    handle.setPointerCapture(event.pointerId);
    handle.classList.add('is-dragging');
    document.body.classList.add('is-resizing-sidebar');
    schedule();
  });
  handle.addEventListener('pointermove', (event) => {
    pointer = { x: event.clientX, y: event.clientY };
    if (drag?.id === event.pointerId) resize(drag.size + (fromLeft ? 1 : -1) * (event.clientX - drag.start));
    schedule();
  });
  let hoverTimer;
  function clearHover() {
    clearTimeout(hoverTimer);
    handle.classList.remove('is-hovered');
  }
  handle.addEventListener('pointerenter', (event) => {
    pointer = { x: event.clientX, y: event.clientY };
    schedule();
    if (event.pointerType === 'touch') return;
    const reveal = () => handle.classList.add('is-hovered');
    hoverTimer = setTimeout(reveal, 200);
  });
  handle.addEventListener('pointerleave', clearHover);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
    handle.addEventListener(type, stop);
  window.addEventListener(
    'blur',
    () => {
      clearHover();
      stop();
    },
    { signal },
  );
  handle.addEventListener('keydown', (event) => {
    if (isUnavailable()) return;
    const { minimum, maximum, size } = geometry();
    const increment = fromLeft ? 'ArrowRight' : 'ArrowLeft',
      decrement = fromLeft ? 'ArrowLeft' : 'ArrowRight';
    if (![increment, decrement, 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    resize(
      event.key === 'Home'
        ? minimum
        : event.key === 'End'
          ? maximum
          : size + (event.key === increment ? 1 : -1) * (event.shiftKey ? 50 : 16),
    );
  });
  window.addEventListener('resize', schedule, { signal });
  signal?.addEventListener(
    'abort',
    () => {
      clearHover();
      stop();
      cancelAnimationFrame(frame);
    },
    { once: true },
  );
  schedule();
  return { handle, schedule, stop };
}

export function createSidebarResize(root, sidebar) {
  let panel = sidebar;
  const isUnavailable = () =>
    document.body.classList.contains('mobile-workspace') ||
    panel.classList.contains('demo-loading') ||
    (sidebar.inert && panel === sidebar);

  function geometry(pointer) {
    const box = {
      left: panel.offsetLeft,
      top: panel.offsetTop,
      width: panel.offsetWidth,
      right: panel.offsetLeft + panel.offsetWidth,
      height: panel.offsetHeight,
    };
    const catalog = root.querySelector('.left-panels');
    const style = getComputedStyle(panel);
    const minimum = parseFloat(style.getPropertyValue('--right-sidebar-min'));
    const sceneWidth = parseFloat(style.getPropertyValue('--scene-min-width')) || 120;
    const maximum = Math.max(
      minimum,
      Math.min(
        760,
        box.right - (panel === sidebar ? catalog.offsetLeft + catalog.offsetWidth : 0) - sceneWidth,
      ),
    );
    const length =
      panel === sidebar ? box.height : Math.max(0, sidebar.getBoundingClientRect().bottom - box.top);
    const rail = panel.querySelector(':scope > .cr-nav');
    const extension = panel.querySelector('.cr-extension')?.offsetWidth ?? 0;
    return {
      minimum,
      maximum: Math.max(minimum, maximum - extension),
      size: box.width - extension,
      length,
      left: rail ? box.left + parseFloat(style.getPropertyValue('--workspace-control-size')) : box.left - 26,
      top: box.top,
      marker: pointer ? pointer.y - box.top : length / 2,
    };
  }
  const { stop, schedule } = createResizeHandle(
    root,
    geometry,
    (value) => {
      if (panel === sidebar) panel.style.setProperty('--resized-width', value + 'px');
      else panel.style.width = value + 'px';
      panel.style.minWidth = '0';
    },
    { isUnavailable },
  );
  const observer = new ResizeObserver(schedule);
  observer.observe(panel);
  observer.observe(root.querySelector('.left-panels'));
  new MutationObserver(() => {
    if (isUnavailable() || document.body.matches('.is-loading,.is-switching')) stop();
    schedule();
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  new MutationObserver(schedule).observe(sidebar, {
    attributes: true,
    attributeFilter: ['inert'],
    childList: true,
  });
  return {
    setPanel(value) {
      stop();
      observer.unobserve(panel);
      panel = value;
      observer.observe(panel);
      schedule();
    },
    reset() {
      stop();
      sidebar.style.removeProperty('--resized-width');
      sidebar.style.removeProperty('min-width');
      if (panel !== sidebar) {
        panel.style.removeProperty('width');
        panel.style.removeProperty('min-width');
      }
      schedule();
    },
    refresh: schedule,
  };
}

export function mountExampleSidebar(root, left, right, catalog, mobile) {
  const dock = left.querySelector('.example-dock');
  const picker = left.querySelector('.catalog-picker');
  const toggle = left.querySelector('.catalog-toggle');
  const pin = catalog.querySelector('.catalog-pin');
  const minimumList = 200,
    minimumPage = 275;
  const close = catalog.querySelector('.catalog-close');
  const presentation = createCatalogMotion(catalog, picker, dock.parentElement);
  let width, listWidth, total, list;
  let folded,
    unpinned = false,
    open = false;
  const defaultList = () => Math.max(215, Math.min(246, innerWidth * 0.16));
  const setWidth = (value) => root.style.setProperty('--example-width', value + 'px');
  const unavailable = () =>
    left.inert || mobile.matches || !dock.childElementCount || root.classList.contains('catalog-collapsed');
  const available = () => Math.max(minimumPage, Math.min(720, right.offsetLeft - left.offsetLeft - 240));
  function handle(label, measure, apply, hidden = unavailable) {
    const resize = createResizeHandle(
      root,
      (pointer) => ({
        top: left.offsetTop,
        length: left.offsetHeight,
        marker: pointer ? pointer.y - left.offsetTop : left.offsetHeight / 2,
        ...measure(),
      }),
      apply,
      { fromLeft: true, label, isUnavailable: hidden },
    );
    resize.handle.classList.add('left-resize');
    return resize;
  }
  const outer = handle(
    msg.sidebar.resizeLeft,
    () => ({
      minimum: minimumPage,
      maximum: available(),
      size: left.offsetWidth,
      left: left.offsetLeft + left.offsetWidth,
    }),
    (value) => {
      width = value;
      layout();
    },
  );
  const divider = handle(
    msg.sidebar.resizeCatalog,
    () => ({
      minimum: minimumList - 16,
      maximum: Math.min(360, left.offsetWidth - minimumPage),
      size: catalog.offsetWidth,
      left: left.offsetLeft + catalog.offsetWidth - 12,
    }),
    (value) => {
      listWidth = value;
      layout();
    },
    () => unavailable() || folded,
  );
  outer.handle.ondblclick = () => {
    width = undefined;
    unpinned = false;
    layout();
  };
  divider.handle.ondblclick = () => {
    listWidth = undefined;
    layout();
  };
  function setOpen(value, restore = false) {
    if (open === value || (value && (!folded || unavailable()))) return;
    open = value;
    layout();
    if (open) close.focus({ preventScroll: true });
    else if (restore) picker.focus({ preventScroll: true });
  }
  pin.onclick = () => {
    const pageWidth = folded ? total : total - list;
    unpinned = !folded;
    if (!folded) listWidth = list;
    else if (listWidth < minimumList) listWidth = undefined;
    width = unpinned ? pageWidth : pageWidth + (listWidth ?? defaultList());
    layout({ pageWidth });
    (folded ? picker : pin).focus({ preventScroll: true });
  };
  picker.onclick = () => setOpen(true);
  close.onclick = () => setOpen(false, true);
  document.addEventListener('pointerdown', ({ target }) => {
    if (open && !catalog.contains(target) && !picker.contains(target)) setOpen(false);
  });
  document.addEventListener('keydown', (event) => {
    if (open && event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      setOpen(false, true);
    }
  });
  function layout({ pageWidth } = {}) {
    const limit = available();
    const preferred = Math.min(606, innerWidth * 0.39);
    total = Math.min(limit, width ?? Math.max(304, preferred));
    list = Math.min(total - minimumPage, listWidth ?? defaultList());
    const enabled = !mobile.matches && !!dock.childElementCount;
    folded = enabled && (unpinned || list < minimumList);
    if (!folded || unavailable()) open = false;
    const state = !enabled ? 'list' : !folded ? 'docked' : open ? 'popup' : 'button';
    const slide =
      pageWidth == null
        ? null
        : (progress) => {
            const inset = (folded ? listWidth : list) * progress;
            setWidth(folded ? total + inset : pageWidth + (total - pageWidth) * progress);
            return inset;
          };
    presentation.update(
      state,
      () => {
        setWidth(total);
        if (!folded) left.style.setProperty('--catalog-width', enabled ? list + 'px' : '');
        pin.hidden = folded && limit < minimumList + minimumPage;
        pin.title = folded ? msg.sidebar.dockCatalog : msg.sidebar.undockCatalog;
        pin.setAttribute('aria-label', pin.title);
        picker.setAttribute('aria-expanded', String(open));
        toggle.inert = open || root.classList.contains('catalog-collapsed');
        picker.inert = state !== 'button';
        catalog.inert = state === 'button';
      },
      slide,
    );
    outer.schedule();
    divider.schedule();
  }
  const schedule = () => {
    outer.schedule();
    divider.schedule();
  };
  new ResizeObserver(schedule).observe(left);
  new ResizeObserver(layout).observe(right);
  window.addEventListener('resize', layout);
  mobile.addEventListener('change', layout);
  new MutationObserver(layout).observe(dock, { childList: true });
  new MutationObserver(layout).observe(root, { attributes: true, attributeFilter: ['class'] });
  layout();
  return () => setOpen(false);
}
