import Right from '@icon-park/svg/es/icons/Right';
import Comments from '@icon-park/svg/es/icons/Comments';
import Broadcast from '@icon-park/svg/es/icons/Broadcast';
import { listPanel } from './list-panel.js';
import { locale, msg } from '../../locales/index.js';
import { button, element } from '../../ui/controls.js';
import { updateKeyedList } from '../../ui/list.js';
import { glyph, renderGlyph } from '../../ui/lite-icons.js';
import { robotAvatar } from '../../ui/robot-avatar.js';
import { conversations, ruaId, teams, turns } from '../storage.js';
import { createImagePreview, renderOutputImage } from '../../notebook/image-preview.js';

export function taskQuote(text) {
  const quote = element('details', 'rua-task-quote disclosure');
  const title = element('summary', '', msg.createMode.userTask);
  title.insertAdjacentHTML('afterbegin', glyph(Right, 13));
  quote.append(title, element('div', '', text));
  return quote;
}

export function teamMessage(m, backend, showChannel = false) {
  const row = element('article', 'rua-post');
  const color = conversations.get(ruaId(m.from, backend))?.binding.color;
  const time = new Date(m.time).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const identity = element('bdi', '', m.from);
  if (showChannel) {
    const destination = element('span', '', m.to ?? msg.createMode.teamBoard);
    destination.insertAdjacentHTML('afterbegin', renderGlyph(m.to ? Right : Broadcast, 13));
    identity.append(destination);
  }
  row.append(
    robotAvatar(color, backend === 'real'),
    identity,
    element('time', '', time),
    element('p', '', m.text),
  );
  if (m.userTask) row.append(taskQuote(m.userTask));
  if (m.photo) row.append(renderOutputImage(m.photo));
  return row;
}

export function teamPanel(header) {
  const trigger = button(
    msg.createMode.teamChat,
    Comments,
    null,
    element('span', '', msg.createMode.teamChat),
  );
  const icon = element('i', 'rua-team-icon');
  icon.append(trigger.firstElementChild);
  trigger.prepend(icon);
  const { panel, list, title, track } = listPanel(header, trigger, 'rua-team', () => refresh(true), true);
  createImagePreview(list, () => {});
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
    icon.toggleAttribute('data-unread', !!unread.size);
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
        return teamMessage(m, owner.backend);
      },
    );
  }
  for (const team of Object.values(teams)) team.events.addEventListener('change', () => refresh());
  return () => {
    if (owner !== turns()?.binding || (owner && trigger.title !== msg.createMode.teamTitle(owner.id)))
      refresh();
  };
}
