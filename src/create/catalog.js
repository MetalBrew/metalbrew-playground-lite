import Menu from '@icon-park/svg/es/icons/HamburgerButton';
import Close from '@icon-park/svg/es/icons/Close';
import { msg } from '../locales/index.js';
import { createFocusBackdrop, renderFocusBackdrop } from '../ui/focus-backdrop.js';
import { createFocusMotion, focusGeometry, focusPose } from '../ui/focus-motion.js';
import { motion } from '../ui/lite-motion.js';
import { button } from './controls.js';

export function createCatalog(host, catalog, signal) {
  const backdrop = createFocusBackdrop();
  const trigger = button(msg.ui.examples, Menu, () => toggle(!open), msg.ui.examples);
  const close = button(msg.createMode.close, Close, () => toggle(false));
  trigger.classList.add('cr-catalog', 'glass');
  trigger.setAttribute('aria-expanded', 'false');
  close.classList.add('cr-close-catalog');
  catalog.querySelector('.catalog').append(close);
  host.append(trigger, backdrop);
  backdrop.hidden = true;
  const viewport = catalog.querySelector('.catalog-viewport');
  let open = false;
  const animations = [];
  function reveal() {
    if (catalog.classList.contains('cr-revealed')) return;
    catalog.classList.add('cr-revealed');
    if (motion.reduced()) return;
    const { top, bottom } = viewport.getBoundingClientRect();
    for (const row of viewport.querySelectorAll('summary, .catalog-item')) {
      const rect = row.getBoundingClientRect();
      if (rect.bottom <= top || rect.top >= bottom || !rect.height) continue;
      animations.push(row.animate([
        { opacity: 0, translate: '0 -7px' }, { opacity: 1, translate: '0 0' },
      ], { ...motion.panel, delay: animations.length * 22, fill: 'backwards' }));
    }
  }
  function conceal() {
    catalog.classList.remove('cr-revealed');
    for (const animation of animations.splice(0)) animation.cancel();
  }
  const pose = node => focusPose({ left: 0, top: 0, width: node.offsetWidth, height: node.offsetHeight }, Number(node === catalog));
  const transition = createFocusMotion(position => {
    const geometry = focusGeometry(position);
    const { width, height, appearance } = geometry;
    // Reveal a fixed-size list through the panel. Text never scales with the spring.
    catalog.style.clipPath = `inset(0 calc(100% - ${width}px) calc(100% - ${height}px) 0 round 14px)`;
    if (open && appearance >= .99) reveal();
    geometry.centerX = trigger.offsetLeft + width / 2;
    geometry.centerY = trigger.offsetTop + height / 2;
    renderFocusBackdrop(backdrop, geometry, innerWidth, innerHeight);
  }, () => {
    if (open) catalog.style.removeProperty('clip-path'); else hide();
  });
  function hide() {
    transition.stop();
    open = false;
    trigger.setAttribute('aria-expanded', 'false');
    catalog.classList.remove('cr-popup');
    catalog.inert = false;
    backdrop.hidden = true;
    catalog.style.removeProperty('clip-path');
    trigger.classList.remove('cr-pinned');
    conceal();
  }
  function toggle(value) {
    if (value === open) return;
    open = value;
    trigger.setAttribute('aria-expanded', String(open));
    catalog.inert = !open;
    if (open) {
      trigger.classList.add('cr-pinned');
      catalog.classList.add('cr-popup');
      const active = catalog.querySelector('.catalog-item.active');
      const group = active?.closest('details');
      if (group) {
        group.open = true;
        group.querySelector('summary').setAttribute('aria-expanded', 'true');
      }
      active?.scrollIntoView({ block: 'center' });
      (active || close).focus({ preventScroll: true });
    } else {
      conceal();
      trigger.focus({ preventScroll: true });
    }
    if (backdrop.hidden) {
      backdrop.hidden = false;
      transition.start(pose(trigger), pose(catalog));
    } else transition.retarget(pose(open ? catalog : trigger), { push: true });
  }
  backdrop.onclick = () => toggle(false);
  document.addEventListener('keydown', event => {
    if (open && event.key === 'Escape') { event.preventDefault(); toggle(false); }
  }, { signal });
  document.addEventListener('focusin', event => {
    if (open && event.target !== trigger && !catalog.contains(event.target)) toggle(false);
  }, { signal });
  const observer = new ResizeObserver(() => { if (open) transition.retarget(pose(catalog)); });
  observer.observe(catalog);
  signal.addEventListener('abort', () => { observer.disconnect(); hide(); close.remove(); }, { once: true });
  return hide;
}
