import { msg } from './language.js';
import { icon } from './runtime.js';
import './ui-overlays.css';

export function createUIOverlays(root) {
  const tooltip = document.createElement('div');
  tooltip.id = 'feature-tooltip';
  tooltip.className = 'feature-tooltip floating-surface';
  tooltip.setAttribute('role', 'tooltip');
  tooltip.setAttribute('aria-hidden', 'true');
  tooltip.innerHTML = Array.from({ length: 2 }, () => '<span class="tooltip-copy" aria-hidden="true"><strong class="tooltip-title" hidden></strong><span class="tooltip-description"></span></span>').join('');
  const copies = [...tooltip.children];
  const menu = document.createElement('div');
  menu.id = 'select-menu';
  menu.className = 'select-menu floating-surface';
  menu.setAttribute('role', 'listbox');
  menu.setAttribute('aria-hidden', 'true');
  menu.inert = true;
  root.append(tooltip, menu);
  const controls = new WeakMap();
  let feature, pendingFeature, tooltipPresent = false, copy = 0, tooltipWidth = 0, tooltipHeight = 0, showTimer, hideTimer, exitTimer, moveFrame;
  let pointer = { x: 0, y: 0 }, opened, activeIndex = -1, search = '', searchTime = 0;
  const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(value, maximum));

  function positionTooltip() {
    moveFrame = 0;
    const bounds = tooltip.getBoundingClientRect();
    const width = Math.max(tooltipWidth, bounds.width);
    const height = Math.max(tooltipHeight, bounds.height);
    const x = clamp(pointer.x + 16, 12, window.innerWidth - width - 12);
    const y = pointer.y + 20 + height > window.innerHeight - 12 ? pointer.y - height - 16 : pointer.y + 20;
    tooltip.style.transform = `translate3d(${x}px,${clamp(y, 12, window.innerHeight - height - 12)}px,0)`;
  }
  function finishTooltipExit() {
    clearTimeout(exitTimer);
    if (tooltip.classList.contains('is-visible')) return;
    tooltipPresent = false;
    tooltip.classList.remove('is-present');
  }
  function hideTooltip() {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    pendingFeature = null;
    feature?.removeAttribute('aria-describedby');
    feature = null;
    const visible = tooltip.classList.contains('is-visible');
    tooltip.classList.remove('is-visible');
    tooltip.setAttribute('aria-hidden', 'true');
    if (visible) {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) finishTooltipExit();
      else exitTimer = setTimeout(finishTooltipExit, 300);
    }
  }
  function requestTooltip(target, event) {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    pendingFeature = target;
    if (event?.type.startsWith('pointer')) pointer = { x: event.clientX, y: event.clientY };
    else {
      const bounds = target.getBoundingClientRect();
      pointer = { x: bounds.left, y: bounds.bottom };
    }
    if (target.dataset.featureTitle && !tooltipPresent) {
      showTimer = setTimeout(() => {
        if (pendingFeature === target && target.isConnected) showTooltip(target);
      }, 400);
    } else showTooltip(target);
  }
  function showTooltip(target) {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    clearTimeout(exitTimer);
    const fresh = !tooltipPresent;
    if (fresh) tooltip.style.transition = 'none';
    if (feature !== target) {
      feature?.removeAttribute('aria-describedby');
      feature = target;
      feature.setAttribute('aria-describedby', tooltip.id);
      copy = 1 - copy;
      const title = copies[copy].querySelector('.tooltip-title');
      title.textContent = target.dataset.featureTitle || '';
      title.hidden = !target.dataset.featureTitle;
      copies[copy].querySelector('.tooltip-description').textContent = target.dataset.featureTooltip;
      copies[copy].classList.add('is-current');
      copies[copy].setAttribute('aria-hidden', 'false');
      copies[1 - copy].classList.remove('is-current');
      copies[1 - copy].setAttribute('aria-hidden', 'true');
      const bounds = copies[copy].getBoundingClientRect();
      tooltipWidth = Math.ceil(bounds.width) + 24;
      tooltipHeight = Math.ceil(bounds.height) + 20;
      tooltip.style.width = `${tooltipWidth}px`;
      tooltip.style.height = `${tooltipHeight}px`;
    }
    positionTooltip();
    if (fresh) {
      tooltip.getBoundingClientRect();
      tooltip.style.transition = '';
    }
    tooltipPresent = true;
    tooltip.classList.add('is-present', 'is-visible');
    tooltip.setAttribute('aria-hidden', 'false');
  }
  tooltip.addEventListener('transitionend', (event) => {
    if (event.target === tooltip && event.propertyName === 'opacity' && !tooltip.classList.contains('is-visible')) finishTooltipExit();
  });

  function sync(select) {
    const control = controls.get(select);
    if (!control) return;
    const text = select.selectedOptions[0]?.label || msg.ui.select;
    const label = select.getAttribute('aria-label') || document.getElementById(select.getAttribute('aria-labelledby'))?.textContent || [...(select.labels?.[0]?.childNodes || [])].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join('').trim();
    control.text.textContent = text;
    control.button.disabled = select.disabled;
    control.button.setAttribute('aria-label', label ? `${label} · ${text}` : text);
    if (select.getAttribute('aria-describedby')) control.button.setAttribute('aria-describedby', select.getAttribute('aria-describedby'));
    if (opened?.select === select && select.disabled) closeMenu();
  }
  function enhance(select) {
    if (controls.has(select) || select.multiple || select.size > 1) { sync(select); return; }
    const wrapper = document.createElement('span');
    wrapper.className = 'select-control';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'select-trigger';
    button.setAttribute('role', 'combobox');
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-controls', menu.id);
    button.innerHTML = `<span class="select-value"></span>${icon('down', 18)}`;
    const control = { select, button, text: button.firstElementChild };
    controls.set(select, control);
    select.classList.add('select-source');
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');
    select.after(wrapper);
    wrapper.append(select, button);
    button.addEventListener('click', (event) => {
      event.preventDefault();
      if (opened === control) closeMenu();
      else openMenu(control);
    });
    button.addEventListener('keydown', (event) => handleKey(event, control));
    select.addEventListener('change', () => sync(select));
    select.addEventListener('focus', () => button.focus({ preventScroll: true }));
    sync(select);
  }
  function markActive(index) {
    activeIndex = index;
    for (const option of menu.children) option.classList.toggle('is-active', Number(option.dataset.index) === index);
    const option = menu.querySelector(`[data-index="${index}"]`);
    opened.button.setAttribute('aria-activedescendant', option?.id || '');
    if (option) {
      const top = option.offsetTop, bottom = top + option.offsetHeight;
      if (top < menu.scrollTop) menu.scrollTop = top;
      else if (bottom > menu.scrollTop + menu.clientHeight) menu.scrollTop = bottom - menu.clientHeight;
    }
  }
  function closeMenu() {
    if (!opened) return;
    opened.button.setAttribute('aria-expanded', 'false');
    opened.button.removeAttribute('aria-activedescendant');
    opened = null;
    menu.classList.remove('is-visible');
    menu.setAttribute('aria-hidden', 'true');
    menu.inert = true;
    search = '';
  }
  function positionMenu(button) {
    const bounds = button.getBoundingClientRect();
    const width = Math.min(Math.max(bounds.width, 180), window.innerWidth - 24);
    menu.style.width = `${width}px`;
    const below = window.innerHeight - bounds.bottom - 18, above = bounds.top - 18;
    const upward = below < Math.min(menu.scrollHeight, 220) && above > below;
    menu.style.maxHeight = `${Math.max(0, Math.min(320, upward ? above : below))}px`;
    const height = menu.offsetHeight;
    menu.style.left = `${clamp(bounds.left, 12, window.innerWidth - width - 12)}px`;
    menu.style.top = `${clamp(upward ? bounds.top - height - 6 : bounds.bottom + 6, 12, window.innerHeight - height - 12)}px`;
    menu.style.transformOrigin = upward ? 'bottom center' : 'top center';
  }
  function openMenu(control) {
    closeMenu();
    sync(control.select);
    if (control.select.disabled) return;
    hideTooltip();
    opened = control;
    const { select, button } = control;
    menu.replaceChildren(...[...select.options].map((option, index) => {
      const row = document.createElement('div');
      row.id = `select-option-${index}`;
      row.className = 'select-option';
      row.dataset.index = index;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(index === select.selectedIndex));
      row.setAttribute('aria-disabled', String(option.disabled || !!option.closest('optgroup')?.disabled));
      row.hidden = option.hidden || !!option.closest('optgroup')?.hidden;
      const text = document.createElement('span');
      text.textContent = option.label;
      row.append(text);
      row.insertAdjacentHTML('beforeend', icon('check', 17));
      return row;
    }));
    menu.setAttribute('aria-label', button.getAttribute('aria-label'));
    positionMenu(button);
    menu.inert = false;
    menu.setAttribute('aria-hidden', 'false');
    menu.classList.add('is-visible');
    button.setAttribute('aria-expanded', 'true');
    markActive(select.selectedIndex);
  }
  function choose(index) {
    const { select } = opened;
    const option = menu.querySelector(`[data-index="${index}"]`);
    if (!option || option.hidden || option.getAttribute('aria-disabled') === 'true') return;
    closeMenu();
    if (select.selectedIndex === index) return;
    select.selectedIndex = index;
    sync(select);
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function handleKey(event, control) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Tab') { closeMenu(); return; }
    if (event.key === 'Escape') { closeMenu(); event.stopPropagation(); return; }
    const navigation = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
    const activate = event.key === 'Enter' || event.key === ' ';
    if (!activate && !navigation.includes(event.key) && event.key.length !== 1) return;
    event.preventDefault();
    event.stopPropagation();
    if (opened !== control) { openMenu(control); if (activate) return; }
    if (!opened) return;
    if (activate) { choose(activeIndex); return; }
    const indices = [...menu.children].filter((row) => !row.hidden && row.getAttribute('aria-disabled') !== 'true').map((row) => Number(row.dataset.index));
    if (!indices.length) return;
    const index = indices.indexOf(activeIndex);
    if (event.key === 'Home') markActive(indices[0]);
    else if (event.key === 'End') markActive(indices.at(-1));
    else if (event.key === 'ArrowDown') markActive(indices[(index + 1) % indices.length]);
    else if (event.key === 'ArrowUp') markActive(indices[index < 0 ? indices.length - 1 : (index - 1 + indices.length) % indices.length]);
    else {
      const now = performance.now();
      search = (now - searchTime < 650 ? search : '') + event.key.toLocaleLowerCase();
      searchTime = now;
      const match = indices.find((i) => control.select.options[i].label.toLocaleLowerCase().startsWith(search));
      if (match !== undefined) markActive(match);
    }
  }

  root.addEventListener('pointerover', (event) => {
    if (event.pointerType === 'touch') return;
    const target = event.target.closest('[data-feature-tooltip]');
    if (target && !target.contains(event.relatedTarget)) requestTooltip(target, event);
  });
  root.addEventListener('pointermove', (event) => {
    const target = event.target.closest('[data-feature-tooltip]');
    if (!target || (target !== feature && target !== pendingFeature)) return;
    pointer = { x: event.clientX, y: event.clientY };
    if (feature && !moveFrame) moveFrame = requestAnimationFrame(positionTooltip);
  });
  root.addEventListener('pointerout', (event) => {
    const target = event.target.closest('[data-feature-tooltip]');
    if (!target || target.contains(event.relatedTarget)) return;
    if (pendingFeature === target) { clearTimeout(showTimer); pendingFeature = null; }
    if (feature === target) hideTimer = setTimeout(hideTooltip, 80);
  });
  root.addEventListener('focusin', (event) => {
    if (opened && event.target !== opened.button && !menu.contains(event.target)) closeMenu();
    const target = event.target.closest('[data-feature-tooltip]');
    if (target) requestTooltip(target);
    else hideTooltip();
  });
  root.addEventListener('focusout', (event) => {
    if (event.target === pendingFeature) { clearTimeout(showTimer); pendingFeature = null; }
    if (event.target === feature) hideTimer = setTimeout(hideTooltip, 80);
  });
  root.addEventListener('keydown', (event) => { if (event.key === 'Escape') hideTooltip(); });
  menu.addEventListener('pointerdown', (event) => event.preventDefault());
  menu.addEventListener('pointermove', (event) => {
    const row = event.target.closest('[role="option"]');
    if (opened && row && row.getAttribute('aria-disabled') !== 'true') markActive(Number(row.dataset.index));
  });
  menu.addEventListener('click', (event) => {
    const row = event.target.closest('[role="option"]');
    if (opened && row) choose(Number(row.dataset.index));
  });
  document.addEventListener('pointerdown', (event) => {
    if (opened && !menu.contains(event.target) && !opened.button.contains(event.target)) closeMenu();
  }, true);
  root.addEventListener('scroll', (event) => {
    if (menu.contains(event.target)) return;
    hideTooltip();
    if (!opened || !event.target.contains(opened.button)) return;
    const anchor = opened.button.getBoundingClientRect();
    const scroller = event.target.getBoundingClientRect();
    if (anchor.bottom <= Math.max(0, scroller.top) || anchor.top >= Math.min(window.innerHeight, scroller.bottom)) closeMenu();
    else positionMenu(opened.button);
  }, true);
  window.addEventListener('resize', () => { hideTooltip(); closeMenu(); });
  window.addEventListener('blur', () => { hideTooltip(); closeMenu(); });
  const observer = new MutationObserver((records) => {
    const selects = new Set();
    for (const record of records) {
      const select = record.target.closest?.('select');
      if (select) selects.add(select);
      for (const node of record.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        if (node.matches('select')) selects.add(node);
        node.querySelectorAll('select').forEach((element) => selects.add(element));
      }
    }
    for (const select of selects) if (select.isConnected) enhance(select);
    if (opened && !opened.select.isConnected) closeMenu();
    if (opened && selects.has(opened.select)) openMenu(opened);
    if ((feature && !feature.isConnected) || (pendingFeature && !pendingFeature.isConnected)) hideTooltip();
  });
  observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'selected', 'label', 'aria-label', 'aria-labelledby'] });
  root.querySelectorAll('select').forEach(enhance);
}
