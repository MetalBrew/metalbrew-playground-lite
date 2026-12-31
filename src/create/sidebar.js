import WebPage from '@icon-park/svg/es/icons/WebPage';
import { mountPanel } from './panel.js';
import { mobileWorkspace } from '../ui/mobile-layout.js';
import { resizeColumn } from './column.js';
import { mountAgent } from './host.js';
import Home from '@icon-park/svg/es/icons/Home';
import GameHandle from '@icon-park/svg/es/icons/GameHandle';
import Library from '@icon-park/svg/es/icons/AssemblyLine';
import CodeComputer from '@icon-park/svg/es/icons/CodeComputer';
import Message from '@icon-park/svg/es/icons/Message';
import Terminal from '@icon-park/svg/es/icons/Terminal';
import Down from '@icon-park/svg/es/icons/Down';
import { glyph } from '../ui/lite-icons.js';
import { locale, msg } from '../locales/index.js';
import { createCellControls } from './cells.js';
import { createFiles } from './files.js';
import { createChat } from './chat.js';
import { button, element } from '../ui/controls.js';
import './style.css';

const closed = new DOMException('Workspace closed', 'AbortError');

export function createSidebar(context) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const { detail, interaction, project, execution, editors, status } = context;
  const panels = detail.parentElement;
  const tabs = element('div', 'cr-nav glass');
  tabs.setAttribute('role', 'tablist');
  const orientation = () =>
    tabs.setAttribute('aria-orientation', mobileWorkspace.matches ? 'horizontal' : 'vertical');
  orientation();
  mobileWorkspace.addEventListener('change', orientation, { signal });
  tabs.setAttribute('aria-label', msg.createMode.workspace);
  panels.classList.add('cr-sidebar');
  interaction.before(tabs);
  const disposeCells = context.library ? null : createCellControls(context);
  const column = element('div', 'cr-extension');
  column.id = 'workspace-explorer';
  column.inert = true;
  panels.append(column);
  const disposeColumn = resizeColumn(panels, column, signal);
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
    if (mobileWorkspace.matches) setColumn(null);
  }
  function escape(event) {
    const opener = columns[current]?.button;
    if (event.key !== 'Escape' || !opener || document.querySelector('dialog[open], :popover-open')) return;
    if (event.isComposing || (event.target.type === 'search' && event.target.value)) return;
    opener.focus({ preventScroll: true });
    setColumn(null);
  }
  document.addEventListener('keydown', escape, { signal });
  const panelContext = { ...context, reveal };
  const files = createFiles(panelContext, signal, setColumn, picked, (prompt) => {
    choose(0);
    chat.suggest(prompt, true);
  });
  function reveal(path) {
    if (project.files.get(path) == null) return;
    choose(1);
    files.open(path);
    picked();
  }
  function runEntry(path) {
    if (context.library || typeof project.files.get(path) !== 'string')
      throw Error(msg.createMode.entryMissing);
    const state = status();
    if (!state.ready || state.busy) throw Error(msg.studio.busy);
    reveal(path);
    if (log.inert) toggleOutput();
    return files.runActive('agent');
  }
  const chat = mountAgent(
    context,
    { open: reveal, run: runEntry, context: files.context },
    () => choose(0),
    createChat,
    setColumn,
    picked,
  );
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
  let logBackend;
  const chevron = element('span', 'cr-chevron');
  chevron.innerHTML = glyph(Down, 16);
  header.setAttribute('aria-controls', log.id);
  header.setAttribute('aria-expanded', 'true');
  header.append(origin, chevron);
  output.append(header, log);
  if (!context.library) {
    detail.append(output);
    if (mobileWorkspace.matches) toggleOutput();
  }
  function toggleOutput() {
    const expanded = header.getAttribute('aria-expanded') !== 'true';
    header.setAttribute('aria-expanded', String(expanded));
    log.inert = !expanded;
    if (expanded) log.scrollTop = log.scrollHeight;
  }
  function print(item) {
    const line = element(item.path ? 'button' : 'div', 'cr-line', item.text);
    const { backend } = status();
    if (backend !== logBackend) {
      log.replaceChildren();
      logBackend = backend;
      origin.textContent = backend === 'real' ? 'REAL' : '';
    }
    if (item.error) line.classList.add('error');
    if (item.path)
      line.onclick = () => {
        if (!item.path) return;
        reveal(item.path);
        editors.get(item.cell)?.dom.scrollIntoView({ block: 'center' });
      };
    if (log.childElementCount >= 150) log.firstChild.remove();
    if (!log.childElementCount && log.inert) toggleOutput();
    log.append(line);
    if (!detail.hidden && !log.hidden) log.scrollTop = log.scrollHeight;
  }
  execution.listen(print);
  function choose(index, toggle = false, start) {
    const change = () => {
      selectPage(index, toggle);
      start?.();
    };
    if (
      !mobileWorkspace.matches &&
      context.teleop &&
      current !== index &&
      (index === teleopIndex || current === teleopIndex)
    ) {
      context.ui.animateLayout([panels], change);
    } else change();
  }
  function selectPage(index, toggle) {
    if (mobileWorkspace.matches && (current !== index || toggle)) {
      const expand =
        current === index ? panels.parentElement.dataset.sheet === 'half' : index === 0 || index === 1 || (index === 2 && !!context.role);
      panels.dispatchEvent(
        new CustomEvent('sheetrequest', { bubbles: true, detail: expand ? 'expanded' : 'half' }),
      );
    }
    if (current === index) return;
    if (current === 1) files.hide();
    if (current === 2 && context.library) context.leaveLibrary?.();
    if (pages[current] === context.teleop && context.teleop) context.ui.clearPressed();
    current = index;
    displayColumn();
    panels.querySelectorAll(':popover-open').forEach((menu) => menu.hidePopover());
    pages.forEach((page, i) => {
      const active = i === index;
      if (page === context.home && !mobileWorkspace.matches && !context.role) return;
      page.hidden = !active;
      buttons[i].setAttribute('aria-selected', String(active));
      buttons[i].tabIndex = active ? 0 : -1;
    });
    tabs.style.setProperty('--cr-index', order.indexOf(index));
    if (custom.has(index)) showPanel(index);
    if (index === 0) chat.show();
    else if (index === 1) {
      files.measure();
      log.scrollTop = log.scrollHeight;
    }
  }
  const labels = [
    [msg.createMode.chat, Message],
    [msg.createMode.workspace, CodeComputer],
  ];
  if (context.library) labels.push([context.libraryTitle ?? msg.studio.motions, context.libraryIcon ?? Library]);
  const custom = new Map();
  for (const panel of context.entry?.config?.panels ?? []) {
    const page = element('section', 'glass cr-workspace-panel');
    const index = pages.length;
    page.id = 'workspace-panel-' + index;
    detail.before(page);
    pages.push(page);
    labels.push([typeof panel.title === 'string' ? panel.title : panel.title[locale], WebPage]);
    custom.set(index, { path: panel.path, page });
  }
  function showPanel(index) {
    const item = custom.get(index);
    item.view ??= mountPanel(item.page, panelContext, item.path);
  }
  function resetPanels(reopen = true) {
    for (const item of custom.values()) {
      item.view?.destroy();
      item.view = null;
      if (!reopen) item.page.remove();
    }
    if (reopen && custom.has(current)) showPanel(current);
  }
  const order = [];
  const teleopIndex = pages.length;
  if (context.teleop) {
    pages.push(context.teleop);
    labels.push([msg.createMode.teleop, GameHandle]);
  }
  const homeIndex = pages.length;
  pages.push(context.home);
  labels.push(context.role ? [context.role.title, Library] : [msg.createMode.example, Home]);
  const buttons = labels.map(([label, icon], i) => {
    const tab = button(label, icon, () => choose(i, true));
    tab.append(element('span', 'cr-nav-label', label));
    tab.removeAttribute('title');
    tab.id = 'create-tab-' + i;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', pages[i].id);
    pages[i].setAttribute('role', 'tabpanel');
    pages[i].setAttribute('aria-labelledby', tab.id);
    return tab;
  });
  if (context.teleop) buttons[teleopIndex].classList.add('teleop-tab');
  function arrange() {
    order.length = 0;
    if (context.role || mobileWorkspace.matches) order.push(homeIndex);
    if (context.picker?.active) order.push(teleopIndex);
    if (context.library) order.push(2);
    order.push(...custom.keys(), 0, 1);
    tabs.style.setProperty('--cr-count', order.length);
    tabs.replaceChildren(
      ...order.map((i, index) => {
        buttons[i].style.setProperty('--tab-position', index + 1);
        return buttons[i];
      }),
    );
    tabs.style.setProperty('--cr-index', Math.max(0, order.indexOf(current)));
  }
  const dock = panels.parentElement.querySelector('.example-dock');
  function positionHome() {
    if (context.role) return arrange();
    if (mobileWorkspace.matches) {
      panels.insertBefore(context.home, detail);
      context.home.hidden = current !== homeIndex;
    } else {
      if (dock.firstElementChild !== context.home) dock.replaceChildren(context.home);
      context.home.removeAttribute('role');
      context.home.removeAttribute('aria-labelledby');
      context.home.hidden = false;
    }
    arrange();
    if (mobileWorkspace.matches) {
      context.home.setAttribute('role', 'tabpanel');
      context.home.setAttribute('aria-labelledby', buttons[homeIndex].id);
    } else if (current === homeIndex) choose(order[0]);
  }
  positionHome();
  mobileWorkspace.addEventListener('change', positionHome, { signal });
  let previous;
  function showTeleop(method, robot) {
    if (context.picker.active) return choose(teleopIndex);
    previous = current;
    panels.style.setProperty('--teleop-color', robot.color);
    const tab = buttons[teleopIndex];
    const name = element('bdi', 'teleop-name', robot.id);
    name.translate = false;
    tab.querySelector('.cr-nav-label').replaceChildren(msg.createMode.teleop, name);
    tab.setAttribute('aria-label', msg.createMode.teleopTarget(robot.id));
    context.picker.mark(method);
    arrange();
    choose(teleopIndex, false, () => context.setTeleop(method, robot));
  }
  function leaveTeleop() {
    context.picker?.close();
    if (!context.picker?.active) return;
    panels.style.removeProperty('--teleop-color');
    context.picker.mark(null);
    arrange();
    if (current === teleopIndex) choose(order.includes(previous) ? previous : order[0]);
    context.setTeleop(null);
  }
  tabs.onkeydown = (event) => {
    const index = order.indexOf(current);
    const n = order.length;
    const [back, forward] = mobileWorkspace.matches ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    const next =
      order[{ [back]: (index + n - 1) % n, [forward]: (index + 1) % n, Home: 0, End: n - 1 }[event.key]];
    if (next == null) return;
    event.preventDefault();
    choose(next);
    buttons[next].focus();
  };
  choose(custom.keys().next().value ?? (chat.restoreChat ? 0 : order[0]));
  function navigate(event) {
    const request = event.type === 'example-navigate' ? event.detail : null;
    const script = request?.script ?? event.target.closest('button[data-run]')?.dataset.run;
    if (script) {
      const run = script.endsWith('.js') ? context.runJavaScript : script.endsWith('.py') && context.runCode;
      if (status().backend !== 'sim' || !run || typeof project.files.get(script) !== 'string') return;
      if (status().busy || !status().ready) return context.ui.toast(msg.studio.busy);
      run(project.files.get(script), script, 'user');
      return;
    }
    const link = event.target.closest('a[href^="#"]');
    const href = request?.href ?? link?.getAttribute('href');
    if (typeof href !== 'string' || !href.startsWith('#')) return;
    const destination = href.slice(1);
    if (destination === 'demo' && context.ui.hasDemo?.()) return context.ui.startDemo();
    if (destination === 'library' && context.library) choose(2);
    else if (destination === 'chat') {
      choose(0);
      chat.suggest(request?.prompt ?? link?.dataset.prompt ?? link.textContent.trim().replace(/\s+/g, ' '));
    } else if (context.teleop && (destination === 'teleop' || destination === 'teleop/headset')) {
      context.picker.open(destination === 'teleop/headset' ? 'vr-setup' : null);
    } else if (destination === 'workspace') choose(1);
    else if (destination.startsWith('file/')) {
      const path = destination.slice(5);
      const tab = [...custom].find(([, item]) => item.path === path);
      if (tab) choose(tab[0]);
      else if (project.files.has(path)) reveal(path);
      else context.ui.toast(msg.createMode.entryMissing);
    } else return;
    event.preventDefault();
  }
  context.home?.addEventListener('click', navigate, { signal });
  context.home?.addEventListener('example-navigate', navigate, { signal });
  function sync() {
    const { busy, ready } = status();
    files.busy(busy || !ready);
    for (const item of custom.values()) item.view?.sync();
  }
  return {
    showTeleop,
    leaveTeleop,
    sync,
    reveal,
    suggest: chat.suggest,
    stopAgent: chat.stop,
    showAgent(fresh) {
      if (fresh) chat.newChat();
      choose(0);
    },
    showHome() { choose(homeIndex); },
    showLibrary() {
      choose(2);
    },
    backend() {
      chat.backend();
      sync();
    },
    renew(sceneCommand) {
      chat.renew(sceneCommand);
      resetPanels();
      log.replaceChildren();
      logBackend = undefined;
      origin.textContent = '';
    },
    reset() {
      chat.reset();
      resetPanels();
      log.replaceChildren();
      logBackend = undefined;
      origin.textContent = '';
      files.reset();
    },
    freeze() {
      chat.detach();
    },
    dispose() {
      lifetime.abort(closed);
      if (context.home === interaction) panels.insertBefore(interaction, detail);
      output.remove();
      execution.listen(null);
      chat.detach();
      disposeCells?.();
      files.dispose();
      resetPanels(false);
      for (const page of [detail, interaction]) {
        page.hidden = false;
        page.removeAttribute('role');
        page.removeAttribute('aria-labelledby');
      }
      for (const entry of columns) entry?.button.setAttribute('aria-expanded', 'false');
      disposeColumn();
      column.remove();
      tabs.remove();
      panels.classList.remove('cr-sidebar', 'has-column');
    },
  };
}
