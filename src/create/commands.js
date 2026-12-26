import Paperclip from '@icon-park/svg/es/icons/Paperclip';
import Picture from '@icon-park/svg/es/icons/Picture';
import Robot from '@icon-park/svg/es/icons/Robot';
import Message from '@icon-park/svg/es/icons/Message';
import Delete from '@icon-park/svg/es/icons/Delete';
import Stop from '@icon-park/svg/es/icons/Square';
import { Skill } from '../ui/custom-icons.js';
import Download from '@icon-park/svg/es/icons/Download';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import Compress from '@icon-park/svg/es/icons/CollapseTextInput';
import { skills } from './skills.js';
import { bridge } from './local-bridge.js';
import { turns } from './storage.js';
import { locale, msg } from '../locales/index.js';
import { button, element } from '../ui/controls.js';

export const attachmentCommands = [
  ['RUA', 'openRua', Robot],
  ['file', 'attachFile', Paperclip],
  ['media', 'attachMedia', Picture],
];

const commands = [
  ...attachmentCommands,
  ['new', 'newChat', Message],
  ['compact', 'compact', Compress],
  ['reset', 'resetScene', Refresh],
  ['download', 'downloadWorkspace', Download],
  ['delete', 'deleteChat', Delete],
  ['stop', 'stopChat', Stop],
];

export function commandMenu(form, input, run) {
  const host = input.host;
  const list = element('div', 'agent-choices agent-commands cr-popover');
  list.id = 'agent-commands';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', msg.createMode.commands);
  list.hidden = true;
  form.append(list);
  let index = 0;
  function focus(i) {
    const rows = list.children;
    if (!rows.length) return;
    rows[index]?.setAttribute('aria-selected', 'false');
    index = (i + rows.length) % rows.length;
    rows[index].setAttribute('aria-selected', 'true');
    host.setAttribute('aria-activedescendant', rows[index].id);
    rows[index].scrollIntoView({ block: 'nearest' });
  }
  function hide() {
    list.hidden = true;
    host.removeAttribute('aria-activedescendant');
  }
  function refresh() {
    const match = /(?:^|\s)([$/])([^\s$/]*)$/.exec(input.prefix());
    if (!match) return hide();
    const [, trigger, raw] = match;
    const query = raw.toLowerCase();
    list.replaceChildren();
    function option(name, label, icon, action) {
      const row = button(label, icon, () => {
        hide();
        action();
      });
      row.setAttribute('role', 'option');
      row.disabled = name === '/new' && bridge.connected;
      row.id = 'command-' + list.childElementCount;
      row.append(element('span', '', name), element('small', '', label));
      row.onpointerdown = (event) => event.preventDefault();
      const i = list.childElementCount;
      row.onpointermove = () => {
        if (index !== i) focus(i);
      };
      list.append(row);
    }
    if (trigger === '/' && input.value.trim() === '/' + raw) {
      for (const [name, key, icon] of commands) {
        if (turns().binding && ['delete', 'file'].includes(name)) continue;
        if (name.toLowerCase().startsWith(query))
          option('/' + name, msg.createMode[key], icon, () => run(name.toLowerCase()));
      }
    }
    if (!turns().binding)
      for (const skill of skills) {
        if (![skill.id, skill.zh, skill.en].some((name) => name.toLowerCase().includes(query))) continue;
        option(skill[locale], '$' + skill.id, Skill, () => input.insertSkill(skill.id, raw.length + 1));
      }
    if (!list.childElementCount) return hide();
    list.hidden = false;
    focus(0);
  }
  host.setAttribute('aria-controls', list.id);
  host.addEventListener('draftchange', refresh);
  host.addEventListener('compositionend', refresh);
  host.addEventListener('focusout', hide);
  host.addEventListener('pointerdown', hide);
  host.addEventListener(
    'keydown',
    (event) => {
      if (event.isComposing || event.shiftKey || list.hidden) return;
      if (event.key === 'Escape') hide();
      else if (['Enter', 'Tab'].includes(event.key)) list.children[index].click();
      else if (['ArrowDown', 'ArrowUp'].includes(event.key))
        focus(index + (event.key === 'ArrowDown' ? 1 : -1));
      else return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
  return hide;
}
