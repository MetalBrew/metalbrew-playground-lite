import Close from '@icon-park/svg/es/icons/Close';
import History from '@icon-park/svg/es/icons/History';
import Plus from '@icon-park/svg/es/icons/Plus';
import Search from '@icon-park/svg/es/icons/Search';
import Shield from '@icon-park/svg/es/icons/Shield';
import Delete from '@icon-park/svg/es/icons/Delete';
import { glyph } from '../ui/lite-icons.js';
import { locale, msg } from '../locales/index.js';
import { randomUUID } from '../authoring/uuid.js';
import { element, button, attachPopover } from './controls.js';
import { ask } from './dialog.js';
import { runtime } from './host.js';
import { conversations, activeId, chooseChat, directories, turns } from './storage.js';
import { sceneEntry } from '../scenes/index.js';

export function chatControls(header, actions, stop, change) {
  const t = () => msg.createMode;
  function popover(parent, label, icon, prepare) {
    const trigger = button(label, icon);
    const panel = element('div', 'cr-popover agent-menu');
    panel.setAttribute('role', 'dialog');
    parent.append(trigger, panel);
    attachPopover(trigger, panel, () => prepare(panel));
    return trigger;
  }
  function activate(id = randomUUID()) {
    stop();
    runtime()?.permission.revoke();
    chooseChat(id, runtime().project.id);
    change();
  }
  function newChat() {
    if (turns().length) return activate();
    change();
  }
  const panel = element('aside', 'cr-tree agent-menu');
  const history = button(t().chats, History, () => {
    const show = history.getAttribute('aria-expanded') !== 'true';
    runtime().setColumn(show ? panel : null, history);
    if (show) {
      filter();
      search.focus({ preventScroll: true });
    }
  });
  history.setAttribute('aria-expanded', 'false');
  header.append(history);
  const bar = element('div', 'cr-tree-bar');
  bar.append(element('strong', '', t().chats), button(t().close, Close, () => runtime().setColumn(null)));
  function historyList() {
    const field = element('label', 'agent-search');
    field.innerHTML = glyph(Search, 14);
    const search = element('input', '');
    search.setAttribute('aria-label', t().searchChat);
    field.append(search);
    search.placeholder = t().searchChat;
    search.type = 'search';
    const list = element('div', 'agent-history');
    const filter = () => {
      list.replaceChildren();
      const groups = new Map();
      for (const [id, messages] of [...conversations].reverse()) {
        if (search.value && !messages.some(m => ([m.subject, m.prompt, m.answer, m.directory].join(' ')).toLowerCase().includes(search.value.toLowerCase()))) continue;
        const row = element('div', '');
        const title = messages[0]?.subject || messages[0]?.prompt || t().newChat;
        const open = button(title.slice(0, 120), null, () => {
          if (id !== activeId) activate(id);
          runtime().picked();
        });
        open.setAttribute('aria-pressed', String(id === activeId));
        row.append(open, button(t().deleteChat, Delete, async () => {
          if (messages.length && !await ask(t().deleteChat, title.slice(0, 120), t().delete)) return;
          conversations.delete(id);
          directories.delete(id);
          if (id === activeId) activate([...conversations.keys()].at(-1));
          filter();
        }));
        const directory = directories.get(id);
        if (!groups.has(directory)) {
          const section = element('section', '');
          section.append(element('strong', '', sceneEntry(directory)?.title ?? directory));
          list.append(section);
          groups.set(directory, section);
        }
        groups.get(directory).append(row);
      }
      if (!list.children.length) list.append(element('small', 'agent-empty', t().noChat));
    };
    search.oninput = filter;
    panel.replaceChildren(bar, field, list);
    return { search, filter };
  }
  const { search, filter } = historyList();
  header.append(button(t().newChat, Plus, newChat));
  const modes = { read: 'accessRead', ask: 'accessAsk', full: 'accessFull' };
  const access = popover(actions, t().access, Shield, panel => {
    const ctx = runtime();
    const permit = ctx?.permission;
    panel.classList.add('agent-permissions');
    panel.replaceChildren(element('strong', '', t().access));
    for (const [mode, key] of Object.entries(modes)) {
      const row = button(t()[key], null, () => {
        if (ctx !== runtime()) return;
        permit.set(mode);
        refresh();
        panel.hidePopover();
      });
      row.append(element('small', '', t()[key + 'Hint']));
      row.setAttribute('aria-pressed', String((permit?.mode ?? 'read') === mode));
      panel.append(row);
    }
  });
  access.classList.add('agent-access');
  const label = element('span', '');
  access.append(label);
  function refresh() {
    const mode = runtime()?.permission.mode ?? 'read';
    label.textContent = t().access + (locale === 'zh' ? '：' : ': ') + t()[modes[mode]];
    access.dataset.mode = mode;
    access.title = label.textContent;
    access.setAttribute('aria-label', access.title);
  }
  refresh();
  let lastId, lastTitle, lastDirectory;
  function updateHistory(title) {
    const folder = directories.get(activeId);
    if (lastId === activeId && lastTitle === title && lastDirectory === folder) return;
    lastDirectory = folder;
    lastId = activeId;
    lastTitle = title;
    if (history.getAttribute('aria-expanded') === 'true') filter();
  }
  return { refresh, newChat, updateHistory };
}
