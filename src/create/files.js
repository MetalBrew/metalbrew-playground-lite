import More from '@icon-park/svg/es/icons/More';
import FolderPlus from '@icon-park/svg/es/icons/FolderPlus';
import FolderOpen from '@icon-park/svg/es/icons/FolderOpen';
import { ask } from './dialog.js';
import Folder from '@icon-park/svg/es/icons/FolderClose';
import Page from '@icon-park/svg/es/icons/FileText';
import Plus from '@icon-park/svg/es/icons/Plus';
import Close from '@icon-park/svg/es/icons/Close';
import Upload from '@icon-park/svg/es/icons/Upload';
import Download from '@icon-park/svg/es/icons/Download';
import Edit from '@icon-park/svg/es/icons/Edit';
import Delete from '@icon-park/svg/es/icons/Delete';
import { keymap } from '@codemirror/view';
import { searchKeymap } from '@codemirror/search';
import { json } from '@codemirror/lang-json';
import { createPythonEditor } from '../python/editor.js';
import { button, element, menuButton } from './controls.js';
import { msg } from '../locales/index.js';
import { mainFile, download } from './workspace.js';
import { fileContent } from './filesystem.js';

export function createFiles({ project, detail, ui, runCode, status, editors, exportNotebook }, host) {
  const { files, state } = project;
  const toolbar = detail.querySelector('.notebook-toolbar');
  const drawer = element('aside', 'cr-tree glass');
  const tabs = element('div', 'cr-tabs');
  const body = element('div', 'cr-file');
  const tree = element('div', 'cr-paths');
  const actions = element('div', 'cr-tree-bar');
  const scroller = detail.parentElement;
  const opened = new Map();
  const label = msg.createMode.files;
  const toggle = button(label, Folder, () => showTree(drawer.hidden), label);
  const input = element('input', '');
  input.type = 'file'; input.multiple = true; input.hidden = true;
  const run = toolbar.querySelector('[data-nb="run-all"]');
  const listeners = new AbortController();
  const { signal } = listeners;
  const floating = () => host.classList.contains('cr-floating');
  let lastCell;
  detail.addEventListener('focusin', event => {
    lastCell = event.target.closest('[data-cell]')?.dataset.cell || lastCell;
  }, { signal });
  document.addEventListener('pointerdown', event => {
    if (!drawer.hidden && floating() && !drawer.contains(event.target) && !toggle.contains(event.target) && !event.target.closest('dialog')) showTree(false);
  }, { signal });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !drawer.hidden && !document.querySelector('dialog[open], :popover-open')) showTree(false);
  }, { signal });
  let active, notebookScroll = scroller.scrollTop, updating = false;
  toolbar.insertAdjacentElement('afterend', tabs);
  detail.append(body);
  toolbar.append(toggle);
  host.append(drawer);
  drawer.append(actions, tree, input);
  function showTree(show) {
    drawer.hidden = !show;
    toggle.setAttribute('aria-expanded', String(show));
    state.view.tree = show;
    host.classList.toggle('cr-tree-open', show);
  }
  function perform(action) {
    try { action(); } catch (error) { ui.toast(error.message); }
  }
  async function add(folder, parent = '') {
    const path = await ask(folder ? msg.createMode.newFolder : msg.createMode.newFile,
      msg.createMode.pathHint, msg.createMode.createItem, parent + (folder ? 'src' : 'main.py'));
    if (!path) return;
    perform(() => {
      if (files.has(path)) throw Error(msg.createMode.alreadyExists);
      project.write(path, folder ? null : '');
      if (!folder) { open(path); if (floating()) showTree(false); }
    });
  }
  actions.append(element('strong', '', label), button(msg.createMode.newFile, Plus, () => add(false)),
    button(msg.createMode.newFolder, FolderPlus, () => add(true)),
    button(msg.createMode.importFiles, Upload, () => input.click()),
    button(msg.createMode.close, Close, () => showTree(false)));
  input.onchange = async () => {
    for (const file of input.files) {
      if (signal.aborted) break;
      if (files.has(file.name) && !await ask(msg.createMode.replaceFile, file.name, msg.createMode.replace)) continue;
      const data = fileContent(new Uint8Array(await file.arrayBuffer()));
      if (!signal.aborted) perform(() => project.write(file.name, data));
    }
    input.value = '';
  };
  const pathLabel = path => path.split('/').at(-1);
  const collapsed = new Set();
  function renderTree() {
    tree.replaceChildren();
    const paths = new Map(files);
    for (let path of files.keys()) while (path.includes('/')) {
      path = path.slice(0, path.lastIndexOf('/'));
      paths.set(path, null);
    }
    const sorted = [...paths.keys()].sort((a, b) => a === mainFile ? -1 : b === mainFile ? 1 : a.localeCompare(b));
    for (const path of sorted) {
      if ([...collapsed].some(folder => path.startsWith(folder + '/'))) continue;
      const folder = paths.get(path) === null;
      const row = element('div', 'cr-path');
      row.setAttribute('translate', 'no');
      row.style.paddingLeft = (path.split('/').length - 1) * 10 + 'px';
      row.classList.toggle('active', active === path);
      const item = button(path, folder ? collapsed.has(path) ? Folder : FolderOpen : Page, () => {
        if (!folder) { open(path); if (floating()) showTree(false); return; }
        if (collapsed.has(path)) collapsed.delete(path); else collapsed.add(path);
        renderTree();
      });
      item.append(element('span', '', pathLabel(path)));
      if (folder) item.setAttribute('aria-expanded', String(!collapsed.has(path)));
      row.append(item);
      const tools = menuButton(msg.createMode.fileActions, More, () => {
        const items = [];
        const addItem = (title, icon, fn) => items.push(button(title, icon, fn, title));
        if (folder) {
          addItem(msg.createMode.newFile, Plus, () => add(false, path + '/'));
          addItem(msg.createMode.newFolder, FolderPlus, () => add(true, path + '/'));
        } else addItem(msg.createMode.downloadFile, Download, async () => {
          try { download(pathLabel(path), path === mainFile ? await exportNotebook() : files.get(path)); }
          catch (error) { ui.toast(error.message); }
        });
        if (path !== mainFile) {
          addItem(msg.createMode.renameOrMove, Edit, async () => {
            const name = await ask(msg.createMode.newPath, '', msg.createMode.save, path);
            if (name && name !== path) perform(() => {
              const selected = active === path || active.startsWith(path + '/') ? name + active.slice(path.length) : null;
              project.move(path, name);
              if (selected) open(selected);
            });
          });
          addItem(msg.createMode.delete, Delete, async () => {
            if (await ask(folder ? msg.createMode.deleteFolder : msg.createMode.deleteFile, path, msg.createMode.delete)) perform(() => project.move(path));
          });
        }
        return items;
      });
      row.append(tools);
      tree.append(row);
    }
  }
  function close(path) {
    opened.get(path)?.editor?.destroy();
    opened.get(path)?.node.remove();
    opened.delete(path);
    open(active === path ? mainFile : active);
  }
  function renderTabs() {
    tabs.replaceChildren();
    for (const path of [mainFile, ...opened.keys()]) {
      const tab = element('div', 'cr-tab');
      tab.setAttribute('translate', 'no');
      tab.classList.toggle('active', active === path);
      tab.append(button(path, null, () => open(path), path === mainFile ? 'Notebook' : pathLabel(path)));
      if (path !== mainFile) tab.append(button(msg.createMode.close, Close, () => close(path)));
      tabs.append(tab);
    }
    state.view.tabs = [...opened.keys()];
    state.view.active = active;
    renderTree();
  }
  function open(path) {
    if (files.get(path) == null) path = mainFile;
    const file = path !== mainFile;
    if (active === mainFile) notebookScroll = scroller.scrollTop;
    active = path;
    detail.classList.toggle('cr-code-view', file);
    run.title = file ? msg.createMode.runCurrentScript : msg.notebook.runAll;
    run.setAttribute('aria-label', run.title);
    run.querySelector('span').textContent = run.title;
    run.disabled = status().busy || (file && !path.endsWith('.py'));
    run.hidden = file && !path.endsWith('.py');
    if (file && !opened.has(path)) {
      const source = files.get(path);
      const node = element('div', 'cr-source');
      body.append(node);
      let editor;
      if (typeof source === 'string') {
        editor = createPythonEditor({
          parent: node, source, label: path, language: path.endsWith('.py') ? 'Python' : 'Text',
          extensions: [keymap.of(searchKeymap), ...(path.endsWith('.json') ? [json()] : [])],
          change(value) { if (!updating) project.write(path, value, 'editor'); },
        });
      } else node.append(button(msg.createMode.downloadBinary, Download, () => download(pathLabel(path), source), pathLabel(path)));
      opened.set(path, { editor, node });
    }
    for (const [name, view] of opened) view.node.hidden = name !== path;
    renderTabs();
    scroller.scrollTop = file ? 0 : notebookScroll;
    if (file) opened.get(path).editor?.requestMeasure();
    const selected = tabs.querySelector('.active');
    if (selected.offsetLeft < tabs.scrollLeft) tabs.scrollLeft = selected.offsetLeft;
    if (selected.offsetLeft + selected.offsetWidth > tabs.scrollLeft + tabs.clientWidth) tabs.scrollLeft = selected.offsetLeft + selected.offsetWidth - tabs.clientWidth;
  }
  function runFile(event) {
    if (active === mainFile) return;
    event.stopPropagation();
    if (active.endsWith('.py')) runCode(files.get(active), active, 'user');
  }
  run.addEventListener('click', runFile);
  const unsubscribe = project.subscribe((changes, origin) => {
    for (const [path, data] of changes) {
      if (path === mainFile) continue;
      const view = opened.get(path);
      if (view && (!files.has(path) || !!view.editor !== (typeof data === 'string'))) close(path);
      else if (view && origin !== 'editor' && view.editor) {
        updating = true;
        view.editor.dispatch({ changes: { from: 0, to: view.editor.state.doc.length, insert: data } });
        updating = false;
      }
    }
    if (origin !== 'editor' && [...changes.keys()].some(path => path !== mainFile)) renderTree();
  });
  const saved = state.view.active;
  for (const path of state.view.tabs || []) open(path);
  open(saved || mainFile);
  showTree(!!state.view.tree);
  return {
    open,
    reset() {
      for (const view of opened.values()) { view.editor?.destroy(); view.node.remove(); }
      opened.clear(); collapsed.clear();
      scroller.scrollTop = notebookScroll = 0; lastCell = null;
      open(mainFile); showTree(false);
    },
    busy(value) { run.disabled = value || active !== mainFile && !active.endsWith('.py'); },
    context() {
      const entry = active === mainFile && editors.has(lastCell) ? [lastCell, editors.get(lastCell)] : null;
      const editor = entry?.[1] || opened.get(active)?.editor;
      return { path: active, cell: entry?.[0], selection: editor?.state.sliceDoc(editor.state.selection.main.from, editor.state.selection.main.to).slice(0, 4000) };
    },
    dispose() {
      listeners.abort();
      unsubscribe();
      run.title = msg.notebook.runAll;
      run.querySelector('span').textContent = msg.notebook.runAll;
      run.setAttribute('aria-label', msg.notebook.runAll);
      run.removeEventListener('click', runFile);
      for (const view of opened.values()) view.editor?.destroy();
      detail.classList.remove('cr-code-view');
      body.remove(); tabs.remove(); toggle.remove();
      run.hidden = false;
      run.disabled = status().busy;
      scroller.scrollTop = notebookScroll;
    },
  };
}
