import { motion } from './lite-motion.js';
import { msg } from '../locales/index.js';
import { icon } from './lite-icons.js';
import './overlays.css';

export function createUIOverlays(root) {
  const modal = root instanceof HTMLDialogElement;
  const prefix = modal ? 'dialog-' : '';
  const listeners = new AbortController();
  const { signal } = listeners;
  if (modal) root.addEventListener('close', () => listeners.abort(), { once: true });
  const tooltip = document.createElement('div');
  tooltip.id = prefix + 'feature-tooltip';
  tooltip.className = 'feature-tooltip floating-surface';
  tooltip.setAttribute('role', 'tooltip');
  tooltip.setAttribute('aria-hidden', 'true');
  tooltip.innerHTML = Array.from(
    { length: 2 },
    () =>
      '<span class="tooltip-copy" aria-hidden="true"><strong class="tooltip-title" hidden></strong><span class="tooltip-description"></span></span>',
  ).join('');
  const copies = [...tooltip.children];
  const menu = document.createElement('div');
  menu.id = prefix + 'select-menu';
  if (modal) menu.popover = 'manual';
  menu.className = 'select-menu floating-surface';
  menu.setAttribute('role', 'listbox');
  menu.setAttribute('aria-hidden', 'true');
  menu.inert = true;
  root.append(tooltip, menu);
  const controls = new WeakMap();
  let feature,
    pendingFeature,
    tooltipPresent = false,
    copy = 0,
    tooltipWidth = 0,
    tooltipHeight = 0,
    showTimer,
    hideTimer,
    exitTimer,
    moveFrame;
  let pointer = { x: 0, y: 0 },
    opened,
    activeIndex = -1,
    search = '',
    searchTime = 0;
  const attachmentObserver = new MutationObserver(() => {
    if (opened && !root.contains(opened.select)) closeMenu();
    if ((feature && !root.contains(feature)) || (pendingFeature && !root.contains(pendingFeature)))
      hideTooltip();
  });
  function trackAttachments() {
    if (opened || feature || pendingFeature)
      attachmentObserver.observe(root, { childList: true, subtree: true });
    else attachmentObserver.disconnect();
  }
  const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(value, maximum));

  function positionTooltip() {
    moveFrame = 0;
    const tab = feature?.matches('[role="tab"]') && feature.getBoundingClientRect();
    const bounds = tooltip.getBoundingClientRect();
    const width = tab ? tooltipWidth : Math.max(tooltipWidth, bounds.width);
    const height = tab ? tooltipHeight : Math.max(tooltipHeight, bounds.height);
    let x = pointer.x + 16;
    let y = pointer.y + 20 + height > window.innerHeight - 12 ? pointer.y - height - 16 : pointer.y + 20;
    if (tab) {
      x = tab.left - width - 15;
      y = tab.top + (tab.height - height) / 2;
      if (x < 12) y = tab.top - height - 10;
    }
    x = clamp(x, 12, window.innerWidth - width - 12);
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
    trackAttachments();
    const visible = tooltip.classList.contains('is-visible');
    tooltip.classList.remove('is-visible');
    tooltip.setAttribute('aria-hidden', 'true');
    if (visible) {
      if (motion.reduced()) finishTooltipExit();
      else exitTimer = setTimeout(finishTooltipExit, 300);
    }
  }
  function requestTooltip(target, event) {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    pendingFeature = target;
    trackAttachments();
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
    if (
      event.target === tooltip &&
      event.propertyName === 'opacity' &&
      !tooltip.classList.contains('is-visible')
    )
      finishTooltipExit();
  });

  function sync(select) {
    const control = controls.get(select);
    if (!control) return;
    const text = select.selectedOptions[0]?.label || msg.ui.select;
    const label =
      select.getAttribute('aria-label') ||
      document.getElementById(select.getAttribute('aria-labelledby'))?.textContent ||
      [...(select.labels?.[0]?.childNodes || [])]
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent)
        .join('')
        .trim();
    const accessibleLabel = label ? `${label} · ${text}` : text;
    if (control.text.textContent !== text) control.text.textContent = text;
    if (control.button.disabled !== select.disabled) control.button.disabled = select.disabled;
    if (control.button.getAttribute('aria-label') !== accessibleLabel)
      control.button.setAttribute('aria-label', accessibleLabel);
    const description = select.getAttribute('aria-describedby');
    if (description) control.button.setAttribute('aria-describedby', description);
    else control.button.removeAttribute('aria-describedby');
    if (opened?.select === select && select.disabled) closeMenu();
  }
  function enhance(select) {
    if (controls.has(select) || select.multiple || select.size > 1) {
      sync(select);
      return;
    }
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
    new MutationObserver(() => {
      sync(select);
      if (opened === control) openMenu(control);
    }).observe(select, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: [
        'disabled',
        'selected',
        'label',
        'hidden',
        'aria-label',
        'aria-labelledby',
        'aria-describedby',
      ],
    });
    sync(select);
  }
  function suggest(input, values) {
    const select = document.createElement('select');
    select.hidden = true;
    select.append(...values.map((value) => new Option(value, value)));
    (input.closest('label') ?? input).after(select);
    const control = { select, button: input };
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', menu.id);
    function show(filter = '') {
      select.value = input.value;
      const term = filter.toLowerCase();
      for (const option of select.options) option.hidden = !option.value.toLowerCase().includes(term);
      if ([...select.options].every((option) => option.hidden)) return closeMenu();
      if (opened !== control) return openMenu(control);
      for (const option of select.options) {
        const row = menu.children[option.index];
        row.hidden = option.hidden;
        row.setAttribute('aria-selected', String(option.selected));
      }
      positionMenu(input);
      markActive(select.selectedIndex);
    }
    select.onchange = () => {
      input.value = select.value;
    };
    input.addEventListener('focus', () => show());
    input.addEventListener('click', () => {
      if (!opened) show();
    });
    input.addEventListener('input', () => show(input.value));
    input.addEventListener('blur', () => {
      if (opened === control) closeMenu();
    });
    input.addEventListener('keydown', (event) => {
      if (event.isComposing) return;
      if (event.key === 'Enter' && opened === control && activeIndex < 0) return closeMenu();
      if (['ArrowDown', 'ArrowUp'].includes(event.key) && !opened) show();
      if (opened === control && ['ArrowDown', 'ArrowUp', 'Enter', 'Escape', 'Tab'].includes(event.key))
        handleKey(event, control);
    });
  }
  function markActive(index) {
    activeIndex = index;
    for (const option of menu.children)
      option.classList.toggle('is-active', Number(option.dataset.index) === index);
    const option = menu.querySelector(`[data-index="${index}"]`);
    opened.button.setAttribute('aria-activedescendant', option?.id || '');
    if (option) {
      const top = option.offsetTop,
        bottom = top + option.offsetHeight;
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
    if (menu.matches(':popover-open')) menu.hidePopover();
    if (menu.parentNode !== root) {
      menu.removeAttribute('popover');
      root.append(menu);
    }
    menu.setAttribute('aria-hidden', 'true');
    menu.inert = true;
    search = '';
    trackAttachments();
  }
  function positionMenu(button) {
    const bounds = button.getBoundingClientRect();
    const width = Math.min(Math.max(bounds.width, 180), window.innerWidth - 24);
    menu.style.width = `${width}px`;
    const below = window.innerHeight - bounds.bottom - 18,
      above = bounds.top - 18;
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
    trackAttachments();
    const { select, button } = control;
    menu.replaceChildren(
      ...[...select.options].map((option, index) => {
        const row = document.createElement('div');
        row.id = prefix + `select-option-${index}`;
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
      }),
    );
    menu.setAttribute('aria-label', button.getAttribute('aria-label'));
    const parent = button.closest(':popover-open');
    if (parent) {
      parent.append(menu);
      menu.popover = 'manual';
      parent.addEventListener(
        'toggle',
        () => {
          if (opened === control) closeMenu();
        },
        { once: true },
      );
    }
    if (modal || parent) menu.showPopover();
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
    if (event.key === 'Tab') {
      closeMenu();
      return;
    }
    if (event.key === 'Escape' && opened) {
      event.preventDefault();
      closeMenu();
      event.stopPropagation();
      return;
    }
    const navigation = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
    const activate = event.key === 'Enter' || event.key === ' ';
    if (!activate && !navigation.includes(event.key) && event.key.length !== 1) return;
    event.preventDefault();
    event.stopPropagation();
    if (opened !== control) {
      openMenu(control);
      if (activate) return;
    }
    if (!opened) return;
    if (activate) {
      choose(activeIndex);
      return;
    }
    const indices = [...menu.children]
      .filter((row) => !row.hidden && row.getAttribute('aria-disabled') !== 'true')
      .map((row) => Number(row.dataset.index));
    if (!indices.length) return;
    const index = indices.indexOf(activeIndex);
    if (event.key === 'Home') markActive(indices[0]);
    else if (event.key === 'End') markActive(indices.at(-1));
    else if (event.key === 'ArrowDown') markActive(indices[(index + 1) % indices.length]);
    else if (event.key === 'ArrowUp')
      markActive(indices[index < 0 ? indices.length - 1 : (index - 1 + indices.length) % indices.length]);
    else {
      const now = performance.now();
      search = (now - searchTime < 650 ? search : '') + event.key.toLocaleLowerCase();
      searchTime = now;
      const match = indices.find((i) =>
        control.select.options[i].label.toLocaleLowerCase().startsWith(search),
      );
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
    if (feature && !moveFrame && !feature.matches('[role="tab"]'))
      moveFrame = requestAnimationFrame(positionTooltip);
  });
  root.addEventListener('pointerout', (event) => {
    const target = event.target.closest('[data-feature-tooltip]');
    if (!target || target.contains(event.relatedTarget)) return;
    if (pendingFeature === target) {
      clearTimeout(showTimer);
      pendingFeature = null;
      trackAttachments();
    }
    if (feature === target) hideTimer = setTimeout(hideTooltip, 80);
  });
  root.addEventListener('focusin', (event) => {
    if (opened && event.target !== opened.button && !menu.contains(event.target)) closeMenu();
    const target = event.target.closest('[data-feature-tooltip]');
    if (target) requestTooltip(target);
    else hideTooltip();
  });
  root.addEventListener('focusout', (event) => {
    if (event.target === pendingFeature) {
      clearTimeout(showTimer);
      pendingFeature = null;
      trackAttachments();
    }
    if (event.target === feature) hideTimer = setTimeout(hideTooltip, 80);
  });
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hideTooltip();
  });
  menu.addEventListener('pointerdown', (event) => event.preventDefault());
  menu.addEventListener('pointermove', (event) => {
    const row = event.target.closest('[role="option"]');
    if (opened && row && row.getAttribute('aria-disabled') !== 'true') markActive(Number(row.dataset.index));
  });
  menu.addEventListener('click', (event) => {
    const row = event.target.closest('[role="option"]');
    if (opened && row) choose(Number(row.dataset.index));
  });
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (opened && !menu.contains(event.target) && !opened.button.contains(event.target)) closeMenu();
    },
    { capture: true, signal },
  );
  root.addEventListener(
    'scroll',
    (event) => {
      if (menu.contains(event.target)) return;
      hideTooltip();
      if (!opened || !event.target.contains(opened.button)) return;
      const anchor = opened.button.getBoundingClientRect();
      const scroller = event.target.getBoundingClientRect();
      if (
        anchor.bottom <= Math.max(0, scroller.top) ||
        anchor.top >= Math.min(window.innerHeight, scroller.bottom)
      )
        closeMenu();
      else positionMenu(opened.button);
    },
    true,
  );
  window.addEventListener(
    'resize',
    () => {
      hideTooltip();
      closeMenu();
    },
    { signal },
  );
  window.addEventListener(
    'blur',
    () => {
      hideTooltip();
      closeMenu();
    },
    { signal },
  );
  return {
    enhanceSelect: enhance,
    suggest,
    close() {
      hideTooltip();
      closeMenu();
    },
  };
}
