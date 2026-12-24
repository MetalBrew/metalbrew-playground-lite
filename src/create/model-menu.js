import Check from '@icon-park/svg/es/icons/Check';
import Left from '@icon-park/svg/es/icons/Left';
import Right from '@icon-park/svg/es/icons/Right';
import { msg } from '../locales/index.js';
import { motion } from '../ui/lite-motion.js';
import { renderGlyph } from '../ui/lite-icons.js';
import { button, element } from '../ui/controls.js';

export function modelLabel(id) {
  const match = /^gpt-(\d+(?:\.\d+)?)-(astra|luna|terra|sol)$/i.exec(id);
  if (!match) return id;
  const [, version, family] = match;
  return 'GPT-' + version + ' ' + family[0].toUpperCase() + family.slice(1);
}

export function modelMenu(panel, choose) {
  panel.classList.add('agent-model-panel');
  const overview = element('div', 'agent-model-overview');
  const catalog = element('div', 'agent-model-catalog');
  catalog.inert = true;
  const current = button(msg.api.select, null, () => switchView(true));
  current.classList.add('agent-model-choice');
  const label = element('span', '');
  label.translate = false;
  current.replaceChildren(label);
  current.insertAdjacentHTML('beforeend', renderGlyph(Right, 14));
  const back = button(msg.createMode.backToEffort, Left, () => switchView(false), msg.api.select);
  const list = element('div', 'agent-model-list');
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', msg.api.select);
  list.translate = false;
  catalog.append(back, list);
  panel.append(overview, catalog);
  let ids = [],
    active,
    resizing;
  function focusOption(index) {
    const row = list.children[index];
    if (!row) return;
    list.querySelector('[tabindex="0"]')?.setAttribute('tabindex', '-1');
    row.tabIndex = 0;
    row.focus({ preventScroll: true });
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight;
    }
  }
  function populate() {
    list.replaceChildren(
      ...ids.map((id) => {
        const row = button(id, null, () => {
          switchView(false);
          if (id !== active) choose(id);
        });
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', String(id === active));
        row.tabIndex = -1;
        row.replaceChildren(element('span', '', modelLabel(id)));
        if (id === active) row.insertAdjacentHTML('beforeend', renderGlyph(Check, 16, { strokeWidth: 3.2 }));
        return row;
      }),
    );
    focusOption(Math.max(0, ids.indexOf(active)));
  }
  function switchView(browse) {
    const height = panel.getBoundingClientRect().height;
    resizing?.cancel();
    catalog.inert = !browse;
    overview.inert = browse;
    if (browse) populate();
    else current.focus({ preventScroll: true });
    if (!motion.reduced()) {
      resizing = panel.animate(
        [{ height: height + 'px' }, { height: panel.offsetHeight + 'px' }],
        motion.panel,
      );
    }
  }
  panel.addEventListener('beforetoggle', (event) => {
    if (event.newState !== 'open') return;
    resizing?.cancel();
    catalog.inert = true;
    overview.inert = false;
  });
  catalog.onkeydown = (event) => {
    if (event.isComposing) return;
    const i = Array.prototype.indexOf.call(list.children, event.target);
    const index = {
      ArrowUp: i <= 0 ? ids.length - 1 : i - 1,
      ArrowDown: (i + 1) % ids.length,
      Home: 0,
      End: ids.length - 1,
    }[event.key];
    const close = ['Escape', 'ArrowLeft'].includes(event.key);
    if (!close && index == null) return;
    event.preventDefault();
    event.stopPropagation();
    if (close) switchView(false);
    else focusOption(index);
  };
  return {
    overview,
    current,
    update(models, id) {
      ids = models;
      active = id;
      label.textContent = modelLabel(id) || msg.api.select;
      current.disabled = !ids.length;
      if (!catalog.inert && panel.matches(':popover-open')) {
        if (ids.length) populate();
        else switchView(false);
      }
    },
  };
}
