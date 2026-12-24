import Comments from '@icon-park/svg/es/icons/Comments';
import Broadcast from '@icon-park/svg/es/icons/Broadcast';
import Close from '@icon-park/svg/es/icons/Close';
import { locale, msg } from '../../locales/index.js';
import { attachPopover, button, element } from '../../ui/controls.js';
import { createPanelFocus } from '../../ui/focus-backdrop.js';
import { edgeViewport, horizontalList, observeScrollEdges, updateKeyedList } from '../../ui/list.js';
import { renderGlyph } from '../../ui/lite-icons.js';
import { robotAvatar } from '../../ui/robot-avatar.js';
import { conversations, ruaId, teams, turns } from '../storage.js';
import { createImagePreview, renderOutputImage } from '../../notebook/image-preview.js';
import './team-panel.css';

export function teamPanel(header) {
  const trigger = button(
    msg.createMode.teamChat,
    Comments,
    null,
    element('span', '', msg.createMode.teamChat),
  );
  trigger.hidden = true;
  trigger.setAttribute('aria-expanded', 'false');
  const panel = element('section', 'cr-popover rua-team');
  panel.setAttribute('role', 'dialog');
  const title = element('strong', '');
  const bar = element('div', 'rua-team-bar');
  bar.append(
    title,
    button(msg.createMode.close, Close, () => panel.hidePopover()),
  );
  panel.append(bar);
  const { track } = horizontalList(panel, 'rua-channels', { fade: 14 });
  panel.insertAdjacentHTML('beforeend', edgeViewport('rua-team-list', '<div></div>', { blur: false }));
  const list = panel.lastChild.firstChild;
  observeScrollEdges(list);
  createImagePreview(list, () => {});
  header.append(trigger, panel);
  const seen = new WeakMap(),
    tabs = new Map(),
    rows = new Map();
  let owner,
    selected = null;

  function refresh(open = panel.matches(':popover-open')) {
    const binding = turns()?.binding,
      t = msg.createMode;
    const team = teams[binding?.backend];
    trigger.hidden = !team?.available(binding);
    if (owner !== binding || trigger.hidden) {
      if (open) panel.hidePopover();
      owner = binding;
      selected = null;
      open = false;
    }
    if (trigger.hidden) return;
    const channels = [null, ...team.peers(owner).map((p) => p.id)];
    if (!channels.includes(selected)) selected = null;
    const log = team.history(owner, selected);
    if (open) seen.set(log, log.length);
    const unread = new Set(
      channels.filter((id) => {
        const messages = id === selected ? log : team.history(owner, id);
        const offset = seen.get(messages) ?? 0;
        for (let i = messages.length - 1; i >= offset; i--) if (messages[i].from !== owner.id) return true;
        return false;
      }),
    );
    trigger.toggleAttribute('data-unread', !!unread.size);
    if (trigger.lastChild.textContent !== t.teamChat) trigger.lastChild.textContent = t.teamChat;
    trigger.title = t.teamTitle(owner.id);
    trigger.setAttribute('aria-label', trigger.title);
    if (!open) return;

    title.textContent = trigger.title;
    panel.setAttribute('aria-label', title.textContent);
    updateKeyedList(
      track,
      tabs,
      channels,
      (id) => id,
      (id, previous) => {
        const label = id ?? t.teamBoard;
        const tab =
          previous ??
          button(
            label,
            id ? null : Broadcast,
            () => {
              selected = id;
              list.scrollTop = 0;
              refresh();
            },
            label,
          );
        tab.setAttribute('aria-pressed', String(selected === id));
        if (!previous) tab.append(element('span', 'agent-unread'));
        tab.lastChild.hidden = !unread.has(id);
        return tab;
      },
      'x',
    );
    updateKeyedList(
      list,
      rows,
      log.length ? log.toReversed() : [null],
      (m) => m,
      (m, previous) => {
        if (!m) {
          const empty = element('p', 'rua-team-empty', selected ? t.teamDirectEmpty : t.teamBoardEmpty);
          empty.insertAdjacentHTML(
            'afterbegin',
            renderGlyph(selected ? Comments : Broadcast, 46, { strokeWidth: 2 }),
          );
          return empty;
        }
        if (previous) return previous;
        const row = element('article', '');
        const color = conversations.get(ruaId(m.from, owner.backend))?.binding.color;
        const time = new Date(m.time).toLocaleTimeString(locale, {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        row.append(
          robotAvatar(color, owner.backend === 'real'),
          element('bdi', '', m.from),
          element('time', '', time),
          element('p', '', m.text),
        );
        if (m.photo) row.append(renderOutputImage(m.photo));
        return row;
      },
    );
  }
  attachPopover(trigger, panel, () => refresh(true));
  const focus = createPanelFocus(document.body);
  const slot = element('span', 'rua-trigger-slot');
  panel.addEventListener('toggle', () => {
    const open = panel.matches(':popover-open');
    focus.toggle(trigger, panel, open);
    if (open) {
      slot.style.width = trigger.offsetWidth + 'px';
      slot.style.height = trigger.offsetHeight + 'px';
      trigger.before(slot);
      trigger.popover = 'manual';
      trigger.showPopover();
    } else {
      trigger.popover = null;
      slot.remove();
    }
  });
  for (const team of Object.values(teams)) team.events.addEventListener('change', () => refresh());
  return () => {
    if (owner !== turns()?.binding || (owner && trigger.title !== msg.createMode.teamTitle(owner.id)))
      refresh();
  };
}
