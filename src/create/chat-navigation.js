import Terminal from '@icon-park/svg/es/icons/Terminal';
import { bridge, bridgeId, bridgeTitle } from './local-bridge.js';
import Close from '@icon-park/svg/es/icons/Close';
import Delete from '@icon-park/svg/es/icons/Delete';
import Message from '@icon-park/svg/es/icons/Message';
import Plus from '@icon-park/svg/es/icons/Plus';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import RightBar from '@icon-park/svg/es/icons/RightBar';
import { msg } from '../locales/index.js';
import { sceneEntry } from '../scenes/index.js';
import { button, element } from '../ui/controls.js';
import { edgeViewport, horizontalList, observeScrollEdges, updateKeyedList } from '../ui/list.js';
import { statusDot } from '../ui/lite-icons.js';
import { motion } from '../ui/lite-motion.js';
import { robotAvatar } from '../ui/robot-avatar.js';
import { runtime } from './host.js';
import { chatStatus } from './occupancy.js';
import { activeId, conversations, directories, turns } from './storage.js';
import './chat-navigation.css';

export function chatNavigation(header, activate, newChat, remove) {
  let t = msg.createMode;
  const panel = element('aside', 'cr-tree chat-history');
  const history = button(t.chats, RightBar, () => {
    const show = history.getAttribute('aria-expanded') !== 'true';
    runtime().setColumn(show ? panel : null, history);
    if (show) update();
  });
  history.setAttribute('aria-expanded', 'false');
  const add = button(t.newChatShort, Plus, newChat, element('span', '', t.newChatShort));
  const reset = button(t.resetRua, Refresh, () => remove(activeId), element('span', '', t.reset));
  history.classList.add('chat-sidebar-toggle');
  header.append(add, reset, history);
  const bar = element('div', 'cr-tree-bar');
  bar.append(
    element('strong', '', t.chats),
    button(t.close, Close, () => {
      runtime().setColumn(null);
      history.focus({ preventScroll: true });
    }),
  );
  panel.append(bar);
  panel.insertAdjacentHTML('beforeend', edgeViewport('chat-sections', '<div></div>', { blur: false }));
  const sections = panel.lastChild.firstChild;
  observeScrollEdges(sections);
  const shortcuts = element('nav', 'chat-shortcuts');
  shortcuts.setAttribute('aria-label', t.chats);
  const { track } = horizontalList(shortcuts, 'chat-tabs');
  const tabs = new Map(),
    rows = new Map();
  const scroller = track.parentElement;

  const titles = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const box = target.closest('.chat-subject');
      if (!box) continue;
      const overflow = box.firstChild.offsetWidth - box.clientWidth;
      box.classList.toggle('is-long', overflow > 0);
      box.style.setProperty('--travel', overflow + 'px');
      box.style.setProperty('--duration', 2 + Math.max(0, overflow) / 34 + 's');
    }
  });

  function startChat() {
    newChat();
    runtime().picked();
  }
  let newPage;
  function entry(id, previous, short) {
    if (!id) {
      const start = previous?.title === t.newChat ? previous : button(t.newChat, Plus, startChat, t.newChat);
      start.disabled = bridge.connected;
      start.setAttribute('aria-pressed', String(newPage && !bridge.connected));
      start.classList.add('chat-start');
      return start;
    }
    const chat = conversations.get(id),
      robot = chat.binding;
    const local = id === bridgeId;
    const title = local ? msg.settings.bridgeTitle : (
      chat[0]?.subject ||
      chat[0]?.prompt ||
      chat.draft ||
      (robot ? t.ruaChat : t.newChat)
    ).slice(0, 120);
    const name = robot ? robot.id + ' · ' + title : title;
    const row = previous ?? element('div', 'chat-row');
    let open = row.firstChild;
    if (!open) {
      open = button(name, local ? Terminal : robot ? null : Message, () => {
        if (activeId !== id) activate(id);
        runtime().picked();
      });
      open.classList.add('chat-open');
      if (local) open.classList.add('bridge-tab');
      if (robot) {
        row.classList.add('chat-robot');
        open.replaceChildren(robotAvatar(robot.color, robot.backend === 'real'));
      }
      const copy = element('span', 'chat-copy');
      if (robot) {
        const label = element('bdi', 'chat-name', robot.id);
        if (robot.backend === 'real') label.append(element('span', 'real-badge', 'REAL'));
        copy.append(label);
      }
      if (!robot || !short) {
        const subject = element('span', 'chat-subject');
        subject.append(element('span', ''));
        copy.append(subject);
        titles.observe(subject);
        titles.observe(subject.firstChild);
      }
      open.append(copy);
      if (local) open.insertAdjacentHTML('beforeend', statusDot('green'));
      row.append(open);
      if (!short && !local) {
        const action = button(robot ? t.resetRua : t.deleteChat, robot ? Refresh : Delete, () => remove(id));
        action.classList.add('chat-action');
        row.append(action);
      }
    }
    if (robot) {
      row.style.setProperty('--robot-color', robot.color);
      open.firstChild.style.color = robot.color;
    }
    const label = open.querySelector('.chat-subject > span');
    if (label && label.textContent !== title) label.textContent = title;
    open.title = name;
    open.setAttribute('aria-label', name);
    open.setAttribute('aria-pressed', String(id === activeId));
    if (local) {
      open.dataset.status = 'busy';
      open.title = bridgeTitle();
      open.setAttribute('aria-label', name + ' · ' + open.title);
      return row;
    }
    const status = chat.task?.wake ? 'sleeping' : chat.task ? 'busy' : chat.unread ? 'unread' : '';
    if (open.dataset.status !== status) {
      open.dataset.status = status;
      open.querySelector('.agent-spinner,.agent-unread')?.remove();
      if (status) open.append(chatStatus(chat));
    }
    return row;
  }

  function release(map) {
    for (const [id, row] of map) {
      if (!id || conversations.has(id) || !row.classList.contains('chat-row')) continue;
      for (const node of row.querySelectorAll('.chat-subject,.chat-subject > span')) titles.unobserve(node);
    }
  }
  function update() {
    t = msg.createMode;
    if (add.title !== t.newChatShort) {
      for (const [node, title] of [
        [history, t.chats],
        [add, t.newChatShort],
        [reset, t.resetRua],
      ]) {
        node.title = title;
        node.setAttribute('aria-label', title);
      }
      add.lastChild.textContent = t.newChatShort;
      reset.lastChild.textContent = t.reset;
      bar.firstChild.textContent = t.chats;
    }
    const rua = [],
      agents = [],
      groups = new Map();
    let unread = false;
    for (const [id, chat] of conversations) {
      if (chat.unread) unread = true;
      if (id === bridgeId) continue;
      if (chat.binding) rua.push(id);
      else if (chat.length || chat.draft || chat.attachments?.length) agents.push(id);
    }
    const current = turns();
    newPage = !current?.binding && !agents.includes(activeId);
    add.hidden = !!current?.binding || (!current?.length && !bridge.connected);
    add.disabled = bridge.connected;
    reset.hidden = !current?.binding;
    history.toggleAttribute('data-unread', unread);
    document.getElementById('create-tab-0')?.toggleAttribute('data-unread', unread);

    agents.reverse();
    const time = (id) => conversations.get(id).activity ?? 0;
    const shortcuts = [null, ...agents.toSorted((a, b) => time(b) - time(a)), ...rua];
    if (conversations.has(bridgeId)) shortcuts.unshift(bridgeId);
    release(tabs);
    updateKeyedList(
      track,
      tabs,
      shortcuts,
      (id) => id,
      (id, row) => entry(id, row, true),
      'x',
    );
    const selected = tabs.get(activeId) ?? tabs.get(bridgeId) ?? tabs.get(null);
    const status = activeId === bridgeId || !!current?.task;
    if ((selected !== last || status !== lastStatus) && scroller.clientWidth) {
      lastStatus = status;
      last = selected;
      const left = selected.offsetLeft - scroller.scrollLeft;
      const right = left + selected.offsetWidth - scroller.clientWidth;
      const delta = left < 24 ? left - 24 : right > -24 ? right + 24 : 0;
      if (delta) scroller.scrollBy({ left: delta, behavior: motion.reduced() ? 'instant' : 'smooth' });
    }

    if (history.getAttribute('aria-expanded') !== 'true') return;
    const items = conversations.has(bridgeId) ? [{ id: bridgeId }] : [];
    if (rua.length)
      items.push({ heading: t.ruaAgents, hint: t.ruaDescription }, ...rua.map((id) => ({ id })));
    items.push({ heading: t.globalChat, hint: t.agentDescription }, { start: true });
    for (const id of agents) {
      const folder = directories.get(id);
      if (!groups.has(folder)) groups.set(folder, []);
      groups.get(folder).push({ id });
    }
    for (const [folder, chats] of groups) items.push({ folder }, ...chats);
    release(rows);
    const key = (item) =>
      item.id ?? (item.heading ? 'heading:' + item.heading : item.start ? 'start' : 'folder:' + item.folder);
    updateKeyedList(sections, rows, items, key, (item, row) => {
      if (item.id || item.start) return entry(item.id, row, false);
      if (item.heading) {
        const section = row ?? element('div', 'chat-section-title');
        if (section.lastChild?.textContent !== item.hint) {
          section.replaceChildren(element('h3', '', item.heading), element('p', '', item.hint));
        }
        return section;
      }
      return row ?? element('strong', '', sceneEntry(item.folder)?.title ?? item.folder);
    });
  }
  let last, lastStatus;
  return { shortcuts, update };
}
