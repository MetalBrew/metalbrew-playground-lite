import Magic from '@icon-park/svg/es/icons/Magic';
import Upload from '@icon-park/svg/es/icons/Upload';
import FileText from '@icon-park/svg/es/icons/FileText';
import { locale, msg } from '../locales/index.js';
import { element, button } from './controls.js';
import { skills } from './skills.js';
import { directory } from './storage.js';
import { activeProject } from './host.js';

const tokens = new Map(skills.flatMap(skill => [skill.id, skill.zh.replaceAll(' ', '')].map(name => ['$' + name, skill.id])));
const pattern = new RegExp('\\$(?:' + [...tokens.keys()].map(key => key.slice(1)).join('|') + ')(?![a-zA-Z0-9_])', 'g');
export function highlight(node, text) {
  node.replaceChildren();
  let start = 0;
  for (const match of text.matchAll(pattern)) {
    node.append(text.slice(start, match.index), element('mark', '', match[0]));
    start = match.index + match[0].length;
  }
  node.append(text.slice(start));
}
export const selectedSkills = text => [...text.matchAll(pattern)].map(match => tokens.get(match[0]));

export async function boundProject(id = directory()) {
  return activeProject()?.id === id ? activeProject() : (await import('./tree.js')).resolveProject(id);
}

export function createMentions(form, input, selectFile) {
  const trigger = form.querySelector('[data-studio=attach]');
  const field = element('div', 'agent-field');
  const mirror = element('div', 'agent-mirror');
  mirror.setAttribute('aria-hidden', 'true');
  input.before(field);
  field.append(mirror, input);
  function update() {
    input.style.height = 'auto';
    if (input.scrollHeight) input.style.height = input.scrollHeight + 'px';
    highlight(mirror, input.value + '\n');
    mirror.scrollTop = input.scrollTop;
  }
  input.onscroll = () => { mirror.scrollTop = input.scrollTop; };
  input.addEventListener('input', update);
  new ResizeObserver(update).observe(form.querySelector('.studio-compose-row'));
  const menu = element('div', 'cr-popover agent-picker');
  menu.popover = 'auto';
  const search = element('input', 'agent-filter');
  search.type = 'search';
  search.setAttribute('role', 'combobox');
  search.setAttribute('aria-controls', 'agent-choices');
  search.setAttribute('aria-expanded', 'true');
  const list = element('div', 'agent-choices');
  list.id = 'agent-choices';
  list.setAttribute('role', 'listbox');
  menu.append(search, list);
  form.append(menu);
  trigger.popoverTargetElement = menu;
  trigger.setAttribute('aria-haspopup', 'listbox');
  let files = [], rows, index;
  function focus(i, scroll = true) {
    if (!rows.length) { search.removeAttribute('aria-activedescendant'); return; }
    rows[index]?.setAttribute('aria-selected', 'false');
    index = (i + rows.length) % rows.length;
    const row = rows[index];
    row.setAttribute('aria-selected', 'true');
    search.setAttribute('aria-activedescendant', row.id);
    if (scroll) row.scrollIntoView({ block: 'nearest' });
  }
  function render() {
    list.replaceChildren();
    rows = [];
    const query = search.value.toLowerCase().trim();
    const t = msg.createMode;
    const matches = value => value.toLowerCase().includes(query);
    function option(icon, label, hint, action) {
      const row = button(label, icon, () => {
        menu.hidePopover();
        input.focus({ preventScroll: true });
        action();
      });
      const i = rows.length;
      row.append(element('span', '', label), element('small', '', hint));
      row.id = 'agent-option-' + i;
      row.tabIndex = -1;
      row.setAttribute('role', 'option');
      row.onpointermove = () => { if (index !== i) focus(i, false); };
      rows.push(row);
      list.append(row);
    }
    if (!query || matches(t.attach)) option(Upload, t.attach, 'upload/', () => form.querySelector('.studio-media').click());
    const filtered = skills.filter(s => matches([s.zh, s.en, '$' + s.id].join(' ')));
    if (filtered.length) list.append(element('strong', '', t.skills));
    for (const skill of filtered) {
      const token = '$' + (locale === 'zh' ? skill.zh.replaceAll(' ', '') : skill.id);
      option(Magic, skill[locale], '$' + skill.id, () => {
        const start = input.selectionStart;
        const space = start && !/\s/.test(input.value[start - 1]) ? ' ' : '';
        input.setRangeText(space + token + ' ', start, input.selectionEnd, 'end');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    for (const uploaded of [true, false]) {
      const paths = files.filter(path => path.startsWith('upload/') === uploaded && matches(path));
      if (paths.length) list.append(element('strong', '', uploaded ? t.uploads : t.projectFiles));
      for (const path of paths) option(FileText, path, '', () => selectFile(path));
    }
    if (!rows.length) list.append(element('small', 'agent-empty', t.noMatch));
    list.scrollTop = 0;
    focus(0, false);
  }
  function position() {
    const rect = field.parentElement.getBoundingClientRect();
    Object.assign(menu.style, { left: rect.left + 'px', width: rect.width + 'px',
      bottom: (innerHeight - rect.top + 6) + 'px', maxHeight: Math.max(100, rect.top - 16) + 'px' });
  }
  const paths = project => [...project.files].filter(([, data]) => data != null).map(([path]) => path).sort();
  let loading = false, pending = false;
  menu.onbeforetoggle = event => {
    if (event.newState !== 'open') return;
    position();
    search.value = '';
    search.placeholder = msg.createMode.searchContext;
    search.setAttribute('aria-label', search.placeholder);
    loading = activeProject()?.id !== directory();
    pending = false;
    files = loading ? [] : paths(activeProject());
    render();
  };
  menu.ontoggle = async () => {
    const open = menu.matches(':popover-open');
    trigger.setAttribute('aria-expanded', String(open));
    if (!open) return;
    search.focus({ preventScroll: true });
    if (!loading) return;
    try {
      const project = await boundProject();
      if (!menu.matches(':popover-open') || directory() !== project.id) return;
      files = paths(project);
      loading = false;
      render();
      if (pending) rows[index]?.click();
    } catch (error) {
      loading = false;
      list.append(element('small', 'agent-empty', error.message));
    }
  };
  search.oninput = () => { pending = false; render(); };
  menu.onkeydown = event => {
    if (event.isComposing || !['ArrowDown','ArrowUp','Enter','Tab','Escape'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') { menu.hidePopover(); input.focus(); }
    else if (event.key === 'Enter' || event.key === 'Tab') {
      if (loading && !rows.length) pending = true;
      else rows[index]?.click();
    }
    else focus(index + (event.key === 'ArrowDown' ? 1 : -1));
  };
  window.addEventListener('resize', () => { if (menu.matches(':popover-open')) position(); });
  return { update };
}
