import { resizeColumn } from './column.js';
import { mountAgent } from './host.js';
import Library from '@icon-park/svg/es/icons/AssemblyLine';
import Code from '@icon-park/svg/es/icons/CodeBrackets';
import Message from '@icon-park/svg/es/icons/Message';
import Terminal from '@icon-park/svg/es/icons/Terminal';
import Down from '@icon-park/svg/es/icons/Down';
import { glyph } from '../ui/lite-icons.js';
import { msg } from '../locales/index.js';
import { createCellControls } from './cells.js';
import { createFiles } from './files.js';
import { createChat } from './chat.js';
import { button, element } from './controls.js';
import './style.css';

export function createSidebar(context) {
  const { detail, interaction, project, execution, editors, status } = context;
  const panels = detail.parentElement;
  const tabs = element('div', 'cr-nav glass');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-orientation', 'vertical');
  tabs.setAttribute('aria-label', 'Create');
  panels.classList.add('cr-sidebar');
  interaction.before(tabs);
  const disposeCells = context.library ? null : createCellControls(context);
  const column = element('div', 'cr-extension');
  column.id = 'workspace-explorer';
  column.inert = true;
  panels.append(column);
  const disposeColumn = resizeColumn(panels, column);
  const columns = [];
  let current;
  function setColumn(content, button) {
    columns[current]?.button.setAttribute('aria-expanded', 'false');
    columns[current] = content ? { content, button } : null;
    if (content) {
      button.setAttribute('aria-expanded', 'true');
      button.setAttribute('aria-controls', column.id);
    }
    displayColumn();
  }
  function displayColumn() {
    const content = columns[current]?.content;
    column.inert = !content;
    if (content) column.replaceChildren(content);
    panels.classList.toggle('has-column', !!content);
  }
  function picked() {
    if (document.body.classList.contains('mobile-workspace') || matchMedia('(max-width: 1000px)').matches) setColumn(null);
  }
  function escape(event) {
    const opener = columns[current]?.button;
    if (event.key !== 'Escape' || !opener || document.querySelector('dialog[open], :popover-open')) return;
    if (event.isComposing || (event.target.type === 'search' && event.target.value)) return;
    opener.focus({ preventScroll: true });
    setColumn(null);
  }
  document.addEventListener('keydown', escape);
  const files = createFiles(context, setColumn, picked);
  function reveal(path) {
    if (project.files.get(path) == null) return;
    choose(1);
    files.open(path); picked();
  }
  function runEntry(path) {
    if (context.library || typeof project.files.get(path) !== 'string') throw Error(msg.createMode.entryMissing);
    const state = status();
    if (!state.ready || state.busy) throw Error(msg.studio.busy);
    reveal(path);
    if (log.inert) toggleOutput();
    return files.runActive('agent');
  }
  const chat = mountAgent(context, { open: reveal, run: runEntry, context: files.context }, () => choose(0), createChat, setColumn, picked);
  chat.node.id = 'create-chat';
  detail.before(chat.node);
  const pages = [chat.node, detail];
  if (context.library) pages.push(context.library);
  const output = element('section', 'cr-output');
  const header = button(msg.createMode.output, Terminal, toggleOutput, msg.createMode.output);
  const log = element('div', 'cr-log');
  log.dataset.empty = msg.createMode.outputHint;
  log.setAttribute('role', 'log');
  log.setAttribute('translate', 'no');
  log.id = 'create-run-log';
  const origin = element('span', 'cr-origin');
  const chevron = element('span', 'cr-chevron');
  chevron.innerHTML = glyph(Down, 16);
  header.setAttribute('aria-controls', log.id);
  header.setAttribute('aria-expanded', 'true');
  header.append(origin, chevron);
  output.append(header, log);
  if (!context.library) detail.append(output);
  function toggleOutput() {
    const expanded = header.getAttribute('aria-expanded') !== 'true';
    header.setAttribute('aria-expanded', String(expanded));
    log.inert = !expanded;
    if (expanded) log.scrollTop = log.scrollHeight;
  }
  function print(item) {
    const line = element(item.path ? 'button' : 'div', 'cr-line', item.text);
    const source = status().backend.toUpperCase();
    if (origin.textContent && origin.textContent !== source) log.replaceChildren();
    origin.textContent = source;
    origin.classList.toggle('is-real', source === 'REAL');
    if (item.error) line.classList.add('error');
    if (item.path) line.onclick = () => {
      if (!item.path) return;
      reveal(item.path);
      editors.get(item.cell)?.dom.scrollIntoView({ block: 'center' });
    };
    if (log.childElementCount >= 150) log.firstChild.remove();
    log.append(line);
    if (!detail.hidden && !log.hidden) log.scrollTop = log.scrollHeight;
  }
  execution.listen(print);
  function choose(index) {
    if (current === index) return;
    current = index;
    displayColumn();
    panels.querySelectorAll(':popover-open').forEach(menu => menu.hidePopover());
    pages.forEach((page, i) => {
      const active = i === index;
      page.hidden = !active;
      buttons[i].setAttribute('aria-selected', String(active));
      buttons[i].tabIndex = active ? 0 : -1;
    });
    const activeTab = buttons[index];
    tabs.style.setProperty('--cr-index', activeTab.style.gridRow - 1);
    if (index === 0) chat.show();
    else if (index === 1) {
      files.measure();
      log.scrollTop = log.scrollHeight;
    }
  }
  const labels = [[context.library ? 'Agent' : msg.createMode.chat, Message], [msg.createMode.workspace, Code]];
  if (context.library) labels.push([msg.studio.motions, Library]);
  const order = context.library ? [2, 0, 1] : [0, 1];
  tabs.style.setProperty('--cr-count', labels.length);
  const buttons = labels.map(([label, icon], i) => {
    const tab = button(label, icon, () => choose(i));
    tab.style.gridRow = order.indexOf(i) + 1;
    tab.dataset.featureTooltip = label;
    tab.removeAttribute('title');
    tab.id = 'create-tab-' + i;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', pages[i].id);
    pages[i].setAttribute('role', 'tabpanel');
    pages[i].setAttribute('aria-labelledby', tab.id);
    return tab;
  });
  tabs.append(...order.map(index => buttons[index]));
  tabs.onkeydown = event => {
    const index = order.indexOf(current);
    const n = order.length;
    const next = order[{ ArrowUp: (index + n - 1) % n, ArrowDown: (index + 1) % n, Home: 0, End: n - 1 }[event.key]];
    if (next == null) return;
    event.preventDefault();
    choose(next);
    buttons[next].focus();
  };
  choose(context.library ? 2 : 1);
  function sync() {
    const { busy, ready } = status();
    files.busy(busy || !ready);
  }
  return {
    sync, reveal, showAgent(fresh) { if (fresh) chat.newChat(); choose(0); }, showLibrary() { choose(2); },
    backend(value) {

      chat.backend(value);
      sync();
    },
    reset() { chat.reset(); log.replaceChildren(); origin.textContent = ''; files.reset(); },
    freeze() { chat.detach(); },
    dispose() {
      output.remove();
      execution.listen(null);
      chat.detach(); disposeCells?.(); files.dispose();
      for (const page of [detail]) {
        page.hidden = false;
        page.removeAttribute('role');
        page.removeAttribute('aria-labelledby');
      }
      document.removeEventListener('keydown', escape);
      for (const entry of columns) entry?.button.setAttribute('aria-expanded', 'false');
      disposeColumn(); column.remove(); tabs.remove();
      panels.classList.remove('cr-sidebar', 'has-column');
    },
  };
}
