import { mobileDevice } from '../ui/device.js';
import { previewFile } from './file-preview.js';
import Robot from '@icon-park/svg/es/icons/Robot';
import Share from '@icon-park/svg/es/icons/Share';
import { t } from '../workshop/common.js';
import DataFile from '@icon-park/svg/es/icons/DataFile';
import AudioFile from '@icon-park/svg/es/icons/AudioFile';
import { renderGlyph } from '../ui/lite-icons.js';
import More from '@icon-park/svg/es/icons/More';
import FolderPlus from '@icon-park/svg/es/icons/FolderPlus';
import FolderOpen from '@icon-park/svg/es/icons/FolderOpen';
import { ask } from '../ui/prompt.js';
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
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { createPythonEditor } from '../python/editor.js';
import { button, element, menuButton } from '../ui/controls.js';
import { msg } from '../locales/index.js';
import { isNotebook, download, uniquePath } from '../workspace/store.js';
import { isGeometry, isCAD, precompileCAD } from '../workspace/geometry.js';
import { exportOBJ } from '../workspace/export-obj.js';
import { fileContent } from '../workspace/filesystem.js';

function filePlaceholder(name, data) {
  const panel = element('section', 'cr-file-placeholder');
  const icon = element('div', 'cr-file-symbol');
  const extension = /\.([a-z0-9]{1,12})$/i.exec(name)?.[1].toUpperCase();
  const audio = ['FLAC', 'MP3', 'WAV', 'OGG', 'M4A'].includes(extension);
  icon.innerHTML = renderGlyph(audio ? AudioFile : DataFile, 38);
  const size = data.byteLength;
  const unit = Math.min(3, Math.floor(Math.log2(Math.max(1, size)) / 10));
  const bytes =
    (size / 1024 ** unit).toLocaleString(undefined, { maximumFractionDigits: 1 }) +
    ' ' +
    ['B', 'KB', 'MB', 'GB'][unit];
  const title = element('strong', '', name);
  title.translate = false;
  const info = [extension, bytes].filter(Boolean).join(' · ');
  panel.append(
    icon,
    title,
    element('small', '', info),
    element('span', '', msg.createMode.noTextPreview),
    button(msg.createMode.downloadFile, Download, () => download(name, data), msg.createMode.downloadFile),
  );
  return panel;
}

export function createFiles(context, signal, setColumn, picked, suggest) {
  const { project, detail, ui, runAll, runCode, status, editors, exportNotebook, library, importProject } =
    context;
  const { files, state } = project;
  const scroll = detail.querySelector('.cr-document-scroll');
  const toolbar = detail.querySelector('.notebook-toolbar');
  const drawer = element('aside', 'cr-tree');
  const tabs = element('div', 'cr-tabs');
  const body = element('div', 'cr-file');
  const tree = element('div', 'cr-paths');
  const actions = element('div', 'cr-tree-bar');
  const empty = element('div', 'cr-empty');
  empty.append(
    button(msg.createMode.openFile, FolderOpen, () => showTree(true), msg.createMode.openFile),
    button(msg.createMode.newFile, Plus, () => add(false), msg.createMode.newFile),
  );
  body.append(empty);
  const opened = new Map();
  const label = msg.createMode.files;
  const toggle = button(
    label,
    Folder,
    () => showTree(toggle.getAttribute('aria-expanded') !== 'true'),
    label,
  );
  toggle.setAttribute('aria-expanded', 'false');
  const input = element('input', '');
  input.type = 'file';
  input.multiple = true;
  input.hidden = true;
  const run = toolbar.querySelector('[data-nb="run-all"]');
  let lastCell;
  detail.addEventListener(
    'focusin',
    (event) => {
      lastCell = event.target.closest('[data-cell]')?.dataset.cell || lastCell;
    },
    { signal },
  );
  let active,
    updating = false;
  toolbar.insertAdjacentElement('afterend', tabs);
  detail.append(body);
  if (importProject && !mobileDevice) {
    const name = t('发布', 'Publish');
    const manual = t('我自己发布', 'Publish myself');
    const assisted = t('Agent 帮我发布', 'Publish with Agent');
    const share = menuButton(
      name,
      Share,
      () => [
        button(
          manual,
          Edit,
          async () => {
            share.firstChild.disabled = true;
            try {
              await (await import('../workshop/publish.js')).publish(context, signal);
            } catch (error) {
              if (!signal.aborted) ui.toast(error.message);
            } finally {
              share.firstChild.disabled = false;
            }
          },
          manual,
        ),
        button(
          assisted,
          Robot,
          () =>
            suggest(
              t(
                '请用创意工坊技能帮我发布当前例程。检查隐私和授权，尽量保留可编辑的源文件，验证仿真和中英文首页。把封面、公开文件和社区约定给我确认后，再提交审核。',
                'Help me publish this project using the Workshop skill. Check privacy and licenses, preserve editable sources where possible, and test the simulation and both home pages. Show me the cover, files and terms for approval before submitting.',
              ),
            ),
          assisted,
        ),
      ],
      name,
    );
    share.firstChild.classList.add('ws-publish');
    share.lastChild.classList.add('ws-publish-menu');
    toolbar.append(share);
  }
  toolbar.append(toggle);
  drawer.append(actions, tree, input);
  function showTree(show) {
    setColumn(show ? drawer : null, toggle);
  }
  function perform(action) {
    try {
      action();
    } catch (error) {
      ui.toast(error.message);
    }
  }
  async function add(folder, parent = '') {
    const initial = uniquePath(
      parent + (folder ? 'src' : !parent && context.runJavaScript ? 'tasks/main.py' : 'main.py'),
      project.occupied,
    );
    const path = await ask(
      folder ? msg.createMode.newFolder : msg.createMode.newFile,
      msg.createMode.pathHint,
      msg.createMode.createItem,
      {
        initial,
        validate: (name) => project.occupied(name) && msg.createMode.alreadyExists,
      },
    );
    if (!path || signal.aborted) return;
    perform(() => {
      if (project.occupied(path)) throw Error(msg.createMode.alreadyExists);
      const source = isNotebook(path)
        ? JSON.stringify(
            {
              nbformat: 4,
              nbformat_minor: 5,
              metadata: {},
              cells: [],
            },
            null,
            2,
          )
        : '';
      project.write(path, folder ? null : source);
      if (!folder) {
        open(path);
        picked();
      }
    });
  }
  actions.append(
    element('strong', '', label),
    button(msg.createMode.newFile, Plus, () => add(false)),
    button(msg.createMode.newFolder, FolderPlus, () => add(true)),
    button(msg.createMode.importFiles, Upload, () => input.click()),
    button(msg.createMode.close, Close, () => showTree(false)),
  );
  input.onchange = async () => {
    for (const file of input.files) {
      if (signal.aborted) break;
      const data = fileContent(new Uint8Array(await file.arrayBuffer()));
      if (signal.aborted) break;
      if (importProject && /\.zip$/i.test(file.name)) {
        try {
          const { readArchive } = await import('../workspace/archive.js');
          const contents = await readArchive(data);
          if (contents) {
            if (
              !signal.aborted &&
              (await ask(msg.createMode.openArchive, msg.createMode.archiveHint, msg.createMode.runTrusted, {
                signal,
              }))
            ) {
              await importProject(contents);
              break;
            }
            continue;
          }
        } catch (error) {
          ui.toast(error.message);
          continue;
        }
      }
      let path = context.getVisual && isGeometry(file.name) ? `scene/models/${file.name}` : file.name;
      if (project.occupied(path)) {
        const choice =
          files.get(path) == null
            ? 'alternative'
            : await ask(msg.createMode.replaceFile, path, msg.createMode.replace, {
                alternative: msg.createMode.keepBoth,
              });
        if (!choice) continue;
        if (choice === 'alternative') path = uniquePath(path, project.occupied);
      }
      if (!signal.aborted) perform(() => project.write(path, data));
    }
    input.value = '';
  };
  const pathLabel = (path) => path.split('/').at(-1);
  const expanded = new Set();
  const converting = new Map();
  async function convert(path, tools, run) {
    if (converting.has(path)) return;
    const spinner = element('i', 'agent-spinner');
    converting.set(path, spinner);
    tools.replaceWith(spinner);
    try {
      await run();
    } catch (error) {
      if (!signal.aborted) ui.toast(error.message, { type: 'error' });
    } finally {
      converting.delete(path);
      if (!signal.aborted) spinner.replaceWith(tools);
    }
  }
  function renderTree() {
    tree.replaceChildren();
    const paths = new Map(files);
    for (let path of files.keys())
      while (path.includes('/')) {
        path = path.slice(0, path.lastIndexOf('/'));
        paths.set(path, null);
      }
    const sorted = [...paths.keys()].sort((a, b) => a.localeCompare(b));
    for (const path of sorted) {
      const parent = path.slice(0, path.lastIndexOf('/'));
      if (path.includes('/') && !expanded.has(parent)) continue;
      const folder = paths.get(path) === null;
      const row = element('div', 'cr-path');
      row.setAttribute('translate', 'no');
      row.style.paddingLeft = (path.split('/').length - 1) * 10 + 'px';
      row.classList.toggle('active', active === path);
      const item = button(path, folder ? (expanded.has(path) ? FolderOpen : Folder) : Page, () => {
        if (!folder) {
          open(path);
          picked();
          return;
        }
        if (expanded.has(path)) expanded.delete(path);
        else expanded.add(path);
        renderTree();
      });
      const label = folder && context.motion?.folderLabel?.(path);
      item.append(element('span', '', label || pathLabel(path)));
      if (folder) item.setAttribute('aria-expanded', String(expanded.has(path)));
      row.append(item);
      const tools = menuButton(msg.createMode.fileActions, More, () => {
        const items = [];
        const addItem = (title, icon, fn) => items.push(button(title, icon, fn, title));
        if (folder) {
          addItem(msg.createMode.newFile, Plus, () => add(false, path + '/'));
          addItem(msg.createMode.newFolder, FolderPlus, () => add(true, path + '/'));
        } else
          addItem(msg.createMode.downloadFile, Download, async () => {
            try {
              download(pathLabel(path), (await exportNotebook(path)) ?? files.get(path));
            } catch (error) {
              ui.toast(error.message);
            }
          });
        if (!folder && context.getVisual && isGeometry(path)) {
          if (isCAD(path))
            addItem(t('预编译压缩网格', 'Precompile mesh'), DataFile, () =>
              convert(path, tools, async () => {
                const result = await precompileCAD(project, path, 'user', signal);
                if (signal.aborted) return;
                ui.toast(t('已生成 ', 'Created ') + pathLabel(result.path), {
                  signal,
                  type: 'success',
                  action: {
                    label: msg.createMode.openFile,
                    run() {
                      open(result.path);
                      picked();
                    },
                  },
                });
              }),
            );
          addItem(t('另存为三角网格 OBJ', 'Save as triangle OBJ'), DataFile, () =>
            convert(path, tools, async () => {
              const stem = pathLabel(path).replace(/\.[^.]+$/, '');
              const output = uniquePath('scene/models/' + stem + '.obj', project.occupied);
              await exportOBJ(context, { source: path, path: output }, 'user', signal);
              if (signal.aborted) return;
              open(output);
              picked();
            }),
          );
        }
        addItem(msg.createMode.renameOrMove, Edit, async () => {
          const name = await ask(msg.createMode.newPath, msg.createMode.pathHint, msg.createMode.save, {
            initial: path,
            validate: (name) => name !== path && project.occupied(name) && msg.createMode.alreadyExists,
          });
          if (name && name !== path && !signal.aborted) perform(() => project.move(path, name));
        });
        addItem(msg.createMode.delete, Delete, async () => {
          if (
            (await ask(
              folder ? msg.createMode.deleteFolder : msg.createMode.deleteFile,
              path,
              msg.createMode.delete,
            )) &&
            !signal.aborted
          )
            perform(() => project.move(path));
        });
        return items;
      });
      row.append(converting.get(path) ?? tools);
      tree.append(row);
    }
  }
  function discard(path) {
    const view = opened.get(path);
    view?.preview?.destroy();
    view?.editor?.destroy();
    view?.node?.remove();
    opened.delete(path);
  }
  function close(path) {
    const keys = [...opened.keys()],
      index = keys.indexOf(path);
    discard(path);
    open(active === path ? (keys[index + 1] ?? keys[index - 1]) : active);
  }
  function renderTabs() {
    tabs.replaceChildren();
    const names = [...opened.keys()].map(pathLabel);
    for (const path of opened.keys()) {
      const tab = element('div', 'cr-tab');
      tab.setAttribute('translate', 'no');
      tab.classList.toggle('active', active === path);
      const name = pathLabel(path);
      tab.append(
        button(path, null, () => open(path), names.indexOf(name) === names.lastIndexOf(name) ? name : path),
        button(msg.createMode.close, Close, () => close(path)),
      );
      tabs.append(tab);
    }
    state.view.tabs = [...opened.keys()];
    state.view.active = active;
    renderTree();
  }
  function geometryFiles() {
    const panel = element('section', 'cr-mesh-list');
    panel.append(
      element('strong', '', t('场景网格', 'Scene meshes')),
      element(
        'p',
        '',
        t(
          '选择物体，将当前模型的形状另存为可编辑的 OBJ。单位为米，不含材质和场景位置。',
          'Save a shape from the active model as an editable OBJ in local metres, without materials or placement.',
        ),
      ),
    );
    for (const body of context.getVisual().bodies) {
      const name = body?.userData.name;
      if (!name || body.userData.robot || !body.children.some((node) => node.isMesh && !node.isInstancedMesh))
        continue;
      const label = t('另存为 OBJ', 'Save as OBJ');
      const row = button(
        label + ' · ' + name,
        Edit,
        async () => {
          try {
            const file = name.replace(/[^a-zA-Z0-9_\-\u4e00-\u9fff]+/g, '-');
            const path = uniquePath('scene/models/' + file + '.obj', project.occupied);
            await exportOBJ(context, { body: name, path }, 'user', signal);
            open(path);
          } catch (error) {
            ui.toast(error.message);
          }
        },
        name,
      );
      row.append(element('small', '', 'OBJ'));
      panel.append(row);
    }
    return panel;
  }
  function open(path, reveal = true) {
    if (files.get(path) == null) path = undefined;
    if (!library && isNotebook(active) && opened.has(active)) {
      opened.set(active, { scroll: scroll.scrollTop, lastCell });
    }
    active = path;
    if (active && reveal) {
      for (let parent = active; parent.includes('/');) {
        parent = parent.slice(0, parent.lastIndexOf('/'));
        expanded.add(parent);
      }
    }
    lastCell = opened.get(path)?.lastCell;
    const file = !!library || !isNotebook(path);
    if (!file) {
      project.selectBook(path);
      if (!opened.has(path)) opened.set(path, {});
    }
    empty.hidden = !!path;
    detail.classList.toggle('cr-code-view', file);
    if (run) {
      run.title = file ? msg.createMode.runCurrentScript : msg.notebook.runAll;
      run.setAttribute('aria-label', run.title);
      run.querySelector('span').textContent = run.title;
      run.hidden =
        file &&
        (!(path?.endsWith('.py') || (context.runJavaScript && path?.endsWith('.js'))) ||
          typeof files.get(path) !== 'string');
      const { busy, ready } = status();
      run.disabled = busy || !ready || run.hidden;
    }
    if (path && file && !opened.has(path)) {
      const source = files.get(path);
      const node = element('div', 'cr-source');
      body.append(node);
      let editor;
      const preview = previewFile(node, path, context, () => filePlaceholder(pathLabel(path), source));
      if (!preview && typeof source === 'string') {
        editor = createPythonEditor({
          parent: node,
          source,
          label: path,
          language: path.endsWith('.py') ? 'Python' : 'Text',
          extensions: [
            keymap.of(searchKeymap),
            ...(path.endsWith('.js') ? [javascript()] : /\.(json|gltf)$/.test(path) ? [json()] : []),
          ],
          change(value) {
            if (!updating) project.write(path, value, 'editor');
          },
        });
      } else if (!preview && path === 'scene/assets/meshes/geometry.bin' && context.getVisual?.()?.bodies) {
        node.append(geometryFiles());
      } else if (!preview) node.append(filePlaceholder(pathLabel(path), source));
      opened.set(path, { editor, node, preview });
    }
    for (const [name, view] of opened)
      if (view.node) {
        view.node.hidden = name !== path;
        if (view.node.hidden) view.preview?.hide?.();
      }
    renderTabs();
    scroll.scrollTop = opened.get(path)?.scroll ?? 0;
    measure();
  }
  function measure() {
    opened.get(active)?.editor?.requestMeasure();
    const selected = tabs.querySelector('.active');
    if (selected)
      tabs.scrollLeft = Math.max(
        selected.offsetLeft + selected.offsetWidth - tabs.clientWidth,
        Math.min(tabs.scrollLeft, selected.offsetLeft),
      );
  }
  function runActive(owner) {
    if (isNotebook(active)) return runAll(owner);
    if (active?.endsWith('.js') && context.runJavaScript) {
      return context.runJavaScript(files.get(active), active, owner);
    }
    if (active?.endsWith('.py')) return runCode(files.get(active), active, owner);
  }
  run?.addEventListener('click', () => runActive('user'), { signal });
  const unsubscribe = project.subscribe((changes, origin, move) => {
    if (origin === 'editor' || origin === 'markdown' || origin === 'select') return;
    const previous = active;
    const renamed = [];
    for (const [path, data] of changes) {
      const view = opened.get(path);
      if (!view) continue;
      if (data == null) {
        discard(path);
        if (move) renamed.push([path, move.to + path.slice(move.from.length)]);
      } else if (view.editor && typeof data === 'string') {
        updating = true;
        view.editor.dispatch({ changes: { from: 0, to: view.editor.state.doc.length, insert: data } });
        updating = false;
      } else if (!isNotebook(path)) {
        discard(path);
        renamed.push([path, path]);
      }
    }
    for (const [, path] of renamed) open(path);
    if (renamed.length || (previous && !opened.has(previous))) {
      open(
        renamed.find(([path]) => path === previous)?.[1] ??
          (opened.has(previous) ? previous : [...opened.keys()].at(-1)),
      );
    } else renderTree();
  });
  const saved = state.view.active;
  for (const path of state.view.tabs ??
    (project.book ? [project.book] : files.has('playground.json') ? ['playground.json'] : []))
    if (files.get(path) != null) open(path, false);
  open(opened.has(saved) ? saved : [...opened.keys()].at(-1), false);
  return {
    open,
    measure,
    runActive,
    hide() {
      opened.get(active)?.preview?.hide?.();
    },
    reset() {
      for (const path of opened.keys()) discard(path);
      expanded.clear();
      scroll.scrollTop = 0;
      lastCell = null;
      open(project.book ?? (files.has('playground.json') ? 'playground.json' : undefined));
    },
    busy(value) {
      for (const view of opened.values()) view.preview?.sync?.();
      if (run) run.disabled = value || run.hidden;
    },
    context() {
      const entry = isNotebook(active) && editors.has(lastCell) ? [lastCell, editors.get(lastCell)] : null;
      const editor = entry?.[1] || opened.get(active)?.editor;
      return {
        path: active,
        cell: entry?.[0],
        selection:
          opened.get(active)?.preview?.selection?.()?.slice(0, 4000) ??
          editor?.state
            .sliceDoc(editor.state.selection.main.from, editor.state.selection.main.to)
            .slice(0, 4000),
      };
    },
    dispose() {
      unsubscribe();
      for (const path of opened.keys()) discard(path);
      detail.classList.remove('cr-code-view');
    },
  };
}
