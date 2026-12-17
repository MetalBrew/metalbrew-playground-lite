import { createCatalog } from './catalog.js';
import { createResizeHandle } from '../ui/sidebar.js';
import Down from '@icon-park/svg/es/icons/Down';
import { mobileWorkspace } from '../ui/mobile-layout.js';
import Exit from '@icon-park/svg/es/icons/Logout';
import { transition } from './transition.js';
import { createCellControls } from './cells.js';
import { createFiles } from './files.js';
import { createChat } from './chat.js';
import { button, element } from './controls.js';
import { msg } from '../locales/index.js';
import { mainFile } from './workspace.js';
import './style.css';

const widths = { left: .38, right: .24 };
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
export function createMode(context) {
  const { detail, interaction, project, stage, ui, execution, toggle, syncViewInsets, wristCameras } = context;
  const panels = detail.parentElement, root = panels.parentElement;
  const scene = document.querySelector('#scene-view'), catalog = root.querySelector('.left-panels');
  const info = root.querySelector('.workspace-info-content'), slot = info.parentElement;
  const cameras = interaction.querySelector('.wrist-camera-controls');
  const layout = { scene, panels, catalog, stage };
  const breadcrumb = interaction.querySelector('.breadcrumb');
  const toolbar = toggle.parentElement;
  const enter = toggle.onclick, initial = toggle.innerHTML;
  let introScroll = 0, hideCatalog, grips, previousTab = 0;
  function align() {
    for (const grip of grips || []) grip.schedule();
    syncViewInsets();
    wristCameras.sync();
  }
  let host, chat, files, disposeCells, listeners, environment, log, selected, height, observer;
  const width = () => window.innerWidth - 48;
  function size() {
    const space = width();
    const right = clamp(widths.right * space, 292, space - 714);
    const left = clamp(widths.left * space, 314, space - right - 400);
    document.body.style.setProperty('--cr-left', left + 'px');
    document.body.style.setProperty('--cr-right', right + 'px');
    document.body.style.setProperty('--cr-menu-width', host.querySelector('.cr-catalog').offsetWidth + 'px');
    host.classList.toggle('cr-floating', space - left - right < 626);
    align();
  }
  function choose(index) {
    const real = context.status().backend === 'real';
    if (real && index === 0) index = cameras ? 3 : 1;
    if (index >= 0) previousTab = index;
    selected = index;
    environment.querySelector('header').firstChild.hidden = real;
    [...environment.querySelector('header').children].forEach((btn, i) => btn.classList.toggle('active', index === i));
    interaction.hidden = index !== 0;
    if (cameras) wristCameras.dock(environment, index === 3);
    info.hidden = index !== 1;
    log.hidden = index !== 2;
    environment.classList.toggle('cr-cameras', index === 3);
    environment.classList.toggle('folded', index < 0);
    environment.style.height = height ? height + 'px' : index === 0 || index === 3 ? 'auto' : index === 1 ? '300px' : '215px';
    const fold = environment.querySelector('header').lastChild;
    fold.setAttribute('aria-expanded', String(index >= 0));
    fold.title = index < 0 ? msg.createMode.expandEnvironment : msg.createMode.collapseEnvironment;
    fold.setAttribute('aria-label', fold.title);
    if (index === 2) log.scrollTop = log.scrollHeight;
    align();
  }
  function print(item, reveal = true) {
    const line = element('button', 'cr-line', item.text);
    if (item.error) line.classList.add('error');
    line.onclick = () => {
      files.open(project.files.has(item.cell) ? item.cell : mainFile);
      context.editors.get(item.cell)?.dom.scrollIntoView({ block: 'center' });
    };
    if (log.childElementCount >= 150) log.firstChild.remove();
    log.append(line);
    if (reveal && selected !== 2 && (item.error || project.files.has(item.cell) || item.cell === 'Agent')) choose(2);
    if (selected === 2) log.scrollTop = log.scrollHeight;
  }
  function mount() {
    listeners = new AbortController();
    const { signal } = listeners;
    introScroll = panels.scrollTop;
    host = element('div', 'cr-host');
    const heading = element('div', 'cr-title');
    heading.append(breadcrumb, toggle);
    host.append(heading);
    root.append(host);
    hideCatalog = createCatalog(host, catalog, signal);
    environment = element('section', 'create-environment glass');
    const header = element('header', '');
    function column(side, label) {
      const left = side === 'left';
      const grip = createResizeHandle(host, pointer => {
        const box = { top: scene.offsetTop, right: scene.offsetLeft + scene.offsetWidth, width: scene.offsetWidth, height: scene.offsetHeight };
        const agentWidth = chat.node.offsetWidth;
        return { minimum: left ? 314 : 292, maximum: width() - 400 - (left ? agentWidth : box.width),
          size: left ? box.width : agentWidth, length: box.height, top: box.top,
          left: left ? box.right - 6 : innerWidth - agentWidth - 30,
          marker: pointer ? pointer.y - box.top : box.height / 2 };
      }, value => { widths[side] = value / width(); size(); }, { signal, label, reverse: left });
      grip.handle.classList.add('cr-' + side);
      return grip;
    }
    const grip = createResizeHandle(host, pointer => {
      const box = { top: environment.offsetTop, left: environment.offsetLeft, width: environment.offsetWidth, height: environment.offsetHeight };
      return { horizontal: true, minimum: 126, maximum: innerHeight * .55, size: box.height,
        length: box.width, left: box.left + box.width / 2 - 12, top: box.top - box.width / 2,
        marker: pointer ? box.left + box.width - pointer.x : box.width / 2 };
    }, value => {
      height = value;
      if (selected < 0) choose(previousTab);
      environment.style.height = height + 'px';
    }, { label: msg.createMode.environmentHeight, signal });
    grips = [column('left', msg.createMode.sceneWidth), column('right', msg.createMode.agentWidth), grip];
    [msg.createMode.controls, msg.createMode.info, msg.createMode.output].forEach((label, index) => header.append(button(label, null, () => choose(index))));
    if (cameras) header.append(button(msg.createMode.cameras, null, () => choose(3)));
    header.append(button(msg.createMode.collapseEnvironment, Down, () => choose(selected < 0 ? previousTab : -1)));
    log = element('div', 'cr-log');
    log.dataset.empty = msg.createMode.outputHint;
    environment.append(header, interaction, info, log);
    host.append(environment);
    disposeCells = createCellControls(context);
    files = createFiles(context, host);
    chat = createChat(context, files);
    host.append(chat.node);
    document.body.classList.add('is-create');
    toggle.title = msg.createMode.exit;
    toggle.replaceChildren(...button(toggle.title, Exit, null, toggle.title).childNodes);
    toggle.onclick = () => leave();
    size();
    choose(project.state.view.environment ?? 0);
    for (const item of execution.log) print(item, false);
    execution.listen(print);
    observer = new ResizeObserver(align);
    observer.observe(environment);
    window.addEventListener('resize', size, { signal });
    window.addEventListener('languagechange', () => { log.dataset.empty = msg.createMode.outputHint; }, { signal });
    mobileWorkspace.addEventListener('change', () => {
      if (mobileWorkspace.matches) {
        leave(false);
        ui.toast(msg.createMode.narrow);
      }
    }, { signal });
  }
  function leave(animate = true) {
    if (!host) return;
    document.activeElement?.blur();
    transition(layout, () => {
      listeners.abort(); observer.disconnect();
      grips = null;
      if (cameras) wristCameras.dock(null);
      execution.listen(null);
      chat.dispose(); disposeCells(); files.dispose();
      project.state.view.scroll = panels.scrollTop;
      project.state.view.environment = selected;
      slot.append(info);
      toolbar.append(toggle);
      interaction.prepend(breadcrumb);
      panels.prepend(interaction);
      info.hidden = interaction.hidden = false;
      host.remove(); host = chat = files = null;
      document.body.classList.remove('is-create');
      toggle.innerHTML = initial;
      toggle.title = msg.createMode.open;
      toggle.onclick = enter;
      panels.scrollTop = introScroll;
      align();
    }, animate);
  }
  return {
    enter(animate = true) {
      if (host) return;
      transition(layout, () => {
        mount();
        panels.scrollTop = project.state.view.scroll || 0;
      }, animate && !document.body.matches('.is-switching, .is-loading, .is-finishing-load'));
    },
    backend(next) {
      if (next === '…') chat?.stop(true);
      chat?.backend(next);
      if (host && next !== '…') choose(selected);
    },
    busy(value) { files?.busy(value); },
    reset() { chat?.reset(); log?.replaceChildren(); files?.reset(); if (host) choose(0); },
    freeze() {
      if (!host) return;
      host.inert = true;
      hideCatalog();
      chat.stop(true);
    },
    dispose() { leave(false); },
  };
}
