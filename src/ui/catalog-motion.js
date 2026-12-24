import { createFocusBackdrop, renderFocusBackdrop } from './focus-backdrop.js';
import { createFocusMotion, focusGeometry } from './focus-motion.js';

const clamp = (value) => Math.max(0, Math.min(1, value));

export function createCatalogMotion(catalog, picker, page) {
  const browser = picker.parentElement;
  const backdrop = createFocusBackdrop();
  backdrop.hidden = true;
  browser.prepend(backdrop);
  const spring = createFocusMotion(render, settle);
  let state, bounds, origin, current, slide;

  function measure(anchor) {
    return {
      x: anchor.offsetLeft,
      y: anchor.offsetTop,
      width: anchor.offsetWidth,
      height: anchor.offsetHeight,
      appearance: state === 'button' ? 0 : 1,
      shade: state === 'popup' ? 1 : 0,
    };
  }

  function poseOf({ width, height, ...position }) {
    return { ...position, logWidth: Math.log(width), logHeight: Math.log(height) };
  }

  function render(pose) {
    current = pose;
    const { x, y } = pose;
    const { width, height, appearance: progress } = focusGeometry(pose);
    const popup = clamp(pose.shade);
    const dock = clamp(progress - popup);
    const pinning = state === 'docked' && popup > 0;
    const sx = pinning ? 1 : width / bounds.width,
      sy = pinning ? 1 : height / bounds.height;
    catalog.style.width = pinning ? width + 'px' : '';
    catalog.style.height = pinning ? height + 'px' : '';
    catalog.style.transform = `translate(${x - bounds.x}px,${y - bounds.y}px) scale(${sx},${sy})`;
    const radius = 12 * (1 - progress) + 16 * popup;
    catalog.style.borderRadius = `${radius / sx}px / ${radius / sy}px`;
    catalog.style.setProperty('--catalog-surface', Math.min(100, popup * 200) + '%');
    catalog.style.setProperty('--catalog-content-percent', clamp((progress - 0.38) / 0.5) * 100 + '%');
    picker.style.opacity = clamp(1 - progress / 0.5);
    picker.style.scale = 1 + progress * 0.3;

    const compact = dock < 0.5;
    page.classList.toggle('is-compact', compact);
    if (slide) {
      page.style.marginLeft = slide(dock) + 'px';
      page.style.marginTop = `calc(var(--picker-space) * ${1 - dock})`;
    } else {
      page.style.opacity = clamp(Math.abs(2 * dock - 1) * 1.35);
      page.style.translate = `${(compact ? dock : dock - 1) * 96}px 0`;
    }
    if (!backdrop.hidden) renderBackdrop({ x, y, width, height, shade: popup });
  }

  function renderBackdrop({ x, y, width, height, shade }) {
    renderFocusBackdrop(
      backdrop,
      {
        centerX: origin.left + x + width / 2,
        centerY: origin.top + y + height / 2,
        width,
        height,
        appearance: clamp(shade),
      },
      innerWidth,
      innerHeight,
    );
  }

  function settle() {
    current = slide = null;
    page.style.marginLeft = page.style.marginTop = '';
    browser.classList.remove('catalog-moving');
    catalog.style.transform = catalog.style.borderRadius = catalog.style.width = catalog.style.height = '';
    for (const key of ['--catalog-content-percent', '--catalog-surface']) catalog.style.removeProperty(key);
    page.classList.toggle('is-compact', state === 'popup' || state === 'button');
    picker.style.opacity = picker.style.scale = page.style.translate = page.style.opacity = '';
    backdrop.hidden = state !== 'popup';
    if (!backdrop.hidden) renderBackdrop(bounds);
  }

  function update(next, layout, resize) {
    const change = next !== state;
    const animate = state && state !== 'list' && next !== 'list' && !browser.inert && browser.offsetHeight;
    const from = current ?? (animate && change && poseOf(measure(state === 'button' ? picker : catalog)));
    if (change) {
      slide = resize;
      page.style.marginLeft = page.style.marginTop = page.style.opacity = page.style.translate = '';
      state = browser.dataset.catalog = next;
      if (next === 'list') delete catalog.dataset.layout;
      else if (next !== 'button') catalog.dataset.layout = next;
      else catalog.dataset.layout ??= 'popup';
    }
    layout();
    if (!animate) {
      spring.stop();
      settle();
      return;
    }
    if (!change && !current && next !== 'popup') return;
    if (next === 'popup') backdrop.hidden = false;
    if (!backdrop.hidden) origin = browser.getBoundingClientRect();
    catalog.style.width = catalog.style.height = '';
    bounds = measure(catalog);
    if (!bounds.width || !bounds.height || !page.offsetWidth || (!change && !current)) {
      spring.stop();
      settle();
      return;
    }
    browser.classList.add('catalog-moving');
    const target = poseOf(next === 'button' ? measure(picker) : bounds);
    if (change) spring.start(from, target, { elastic: next === 'popup', push: false });
    else {
      render(current);
      spring.retarget(target);
    }
  }
  return { update };
}

export function mountCatalogFold(root, left, summary) {
  const toggle = left.querySelector('.catalog-toggle');
  const browser = left.querySelector('.example-browser');
  const spring = createFocusMotion(render, settle);
  let current;

  function bounds(collapsed) {
    const panel = collapsed ? summary : browser;
    return { width: panel.offsetWidth, height: panel.offsetHeight, appearance: collapsed ? 0 : 1 };
  }

  function render(pose) {
    current = pose;
    const progress = clamp(pose.appearance);
    left.style.setProperty('--frame-width', pose.width + 'px');
    left.style.setProperty('--frame-height', pose.height + 'px');
    browser.style.setProperty('--slide', (1 - progress) * 100 + '%');
    browser.style.opacity = clamp((progress - 0.44) / 0.5);
    toggle.style.opacity = clamp((progress - 0.76) / 0.24);
    summary.style.opacity = clamp(1 - progress / 0.5);
    summary.style.scale = 1 + progress * 0.3;
  }

  function settle() {
    current = null;
    left.classList.remove('is-folding');
    left.style.removeProperty('--frame-width');
    left.style.removeProperty('--frame-height');
    browser.style.removeProperty('--slide');
    browser.style.opacity = toggle.style.opacity = summary.style.opacity = summary.style.scale = '';
  }

  function change(collapsed) {
    const from = current ?? bounds(!collapsed);
    root.classList.toggle('catalog-collapsed', collapsed);
    browser.inert = toggle.inert = collapsed;
    summary.inert = !collapsed;
    left.classList.add('is-folding');
    spring.start(from, bounds(collapsed), { elastic: false });
    (collapsed ? summary : toggle).focus({ preventScroll: true });
  }
  toggle.onclick = () => change(true);
  summary.onclick = () => change(false);
}
