import { msg } from '../locales/index.js';

export const isSceneScript = (path) => path.startsWith('scene/') && /\.(js|css)$/.test(path);
export const isNotebook = (path) => path?.toLowerCase().endsWith('.ipynb');
export const sourceText = (source) => (Array.isArray(source) ? source.join('') : source);
export const projects = new Map();
const modified = new Set();

let delta;
export function beginChanges(track = true) {
  delta?.clear();
  delta = track ? new Map() : undefined;
  return delta;
}
export function finishChanges() {
  return delta;
}

export async function undoChanges(diff, resolve, allowed) {
  const grouped = new Map();
  for (const key of diff.keys()) {
    const id = key.split('/')[2];
    if (!grouped.has(id)) grouped.set(id, new Map());
  }
  const targets = await Promise.all([...grouped.keys()].map(resolve));
  if (delta !== diff || !allowed()) throw Error(msg.createMode.interrupted);
  for (const [key, { before }] of diff) {
    const [, , id, ...path] = key.split('/');
    if (!grouped.has(id)) throw Error(msg.createMode.conflict + key);
    grouped.get(id).set(path.join('/'), before);
  }
  for (const project of targets) project.validate(grouped.get(project.id));
  delta = undefined;
  for (const project of targets) project.apply(grouped.get(project.id), 'undo');
  diff.clear();
}

function updateIndicator(id, state) {
  const dirty = !!state.changes.size || !!state.imported;
  if (dirty || state.downloads.size) projects.set(id, state);
  else projects.delete(id);
  if (dirty === modified.has(id)) return;
  if (dirty) modified.add(id);
  else modified.delete(id);
  if (modified.size) window.addEventListener('beforeunload', warn);
  else window.removeEventListener('beforeunload', warn);
  document
    .querySelectorAll('[data-scene="' + id + '"]')
    .forEach((row) => row.classList.toggle('has-work', dirty));
}

const warn = (event) => {
  event.preventDefault();
  event.returnValue = true;
};

export function normalizePath(path) {
  if (
    !path ||
    path.includes('\\') ||
    path.includes('\0') ||
    path.split('/').some((part) => !part || part === '.' || part === '..' || part === '__pycache__')
  )
    throw Error(msg.createMode.invalidPath);
  return path;
}

export function uniquePath(path, occupied) {
  const dot = path.lastIndexOf('.');
  const stem = dot > path.lastIndexOf('/') + 1 ? path.slice(0, dot) : path;
  const suffix = path.slice(stem.length);
  let candidate = path;
  for (let n = 2; occupied(candidate); n++) candidate = stem + '-' + n + suffix;
  return candidate;
}

export function equal(a, b) {
  if (a === b) return true;
  if (!(a instanceof Uint8Array && b instanceof Uint8Array) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function documentSource(notebook) {
  return JSON.stringify(
    {
      ...notebook,
      cells: notebook.cells.map((cell) => ({
        ...cell,
        source: sourceText(cell.source),
        ...(cell.cell_type === 'code' && { outputs: [], execution_count: null }),
      })),
    },
    null,
    2,
  );
}

export function parseDocument(source) {
  const book = JSON.parse(source);
  const ids = new Set();
  if (
    !Array.isArray(book?.cells) ||
    !book.cells.every((cell, index) => {
      if (!cell || typeof cell !== 'object') return false;
      cell.id ??= 'cell-' + index;
      cell.metadata ??= {};
      if (cell.cell_type === 'code') {
        cell.outputs ??= [];
        if (!Array.isArray(cell.outputs) || cell.outputs.some((item) => !item || typeof item !== 'object'))
          return false;
      }
      if (
        !['code', 'markdown'].includes(cell.cell_type) ||
        typeof sourceText(cell.source) !== 'string' ||
        !/^[\w-]{1,100}$/.test(cell.id || '') ||
        ids.has(cell.id)
      )
        return false;
      ids.add(cell.id);
      cell.source = sourceText(cell.source);
      return true;
    })
  )
    throw Error('Invalid notebook cells');
  book.metadata ??= {};
  return book;
}

export function openWorkspace(id, base) {
  const state = projects.get(id) ?? { base, changes: new Map(), downloads: new Map(), view: {} };
  const original = (path) => (state.downloads.has(path) ? state.downloads.get(path) : base.get(path));
  const files = new Map(base);
  for (const [path, value] of state.downloads) files.set(path, value);
  for (const [path, value] of state.changes) {
    if (value === undefined) files.delete(path);
    else files.set(path, value);
  }
  const listeners = new Set();
  const findBook = () => [...files.keys()].find((path) => isNotebook(path) && files.get(path) != null);
  state.view.book ??= findBook();
  const occupied = (path) => files.has(path) || [...files.keys()].some((name) => name.startsWith(path + '/'));
  function signal() {
    updateIndicator(id, state);
  }
  function validate(changes) {
    const next = new Map(files);
    for (const [path, value] of changes) {
      normalizePath(path);
      if (isNotebook(path) && value != null) {
        parseDocument(value);
      }
      if (value === undefined) next.delete(path);
      else next.set(path, value);
    }
    for (const path of next.keys()) {
      let parent = path;
      while (parent.includes('/')) {
        parent = parent.slice(0, parent.lastIndexOf('/'));
        if (next.has(parent) && next.get(parent) !== null)
          throw Error(msg.createMode.invalidPath + ' · ' + parent);
      }
    }
  }
  function apply(changes, origin = 'user', move) {
    const replacingText =
      (origin === 'editor' || origin === 'markdown') &&
      [...changes].every(([path, value]) => typeof files.get(path) === 'string' && typeof value === 'string');
    if (!replacingText) validate(changes);
    const changed = new Map();
    for (const [path, value] of changes) {
      const before = files.get(path);
      if (equal(before, value)) continue;
      if (delta && origin !== 'runtime') {
        const key = '/workspace/' + id + '/' + path;
        const previous = delta.get(key);
        const first = previous ? previous.before : before;
        if (equal(first, value)) delta.delete(key);
        else {
          let from = previous?.from;
          if (move && value !== undefined) {
            const source = move.from + path.slice(move.to.length);
            from = delta.get('/workspace/' + id + '/' + source)?.from ?? source;
          }
          delta.set(key, { before: first, after: value, from });
        }
      }
      if (value === undefined) files.delete(path);
      else files.set(path, value);
      if (origin === 'runtime' && value !== undefined) state.downloads.set(path, value);
      if (equal(original(path), value)) state.changes.delete(path);
      else state.changes.set(path, value);
      if (isSceneScript(path)) {
        if (origin === 'agent' && typeof value === 'string') (state.approved ??= new Map()).set(path, value);
        else state.approved?.delete(path);
      }
      changed.set(path, value);
    }
    if (move && changed.has(state.view.book)) {
      const dest = move.to + state.view.book.slice(move.from.length);
      if (isNotebook(dest)) state.view.book = dest;
    }
    if (files.get(state.view.book) == null) state.view.book = findBook();
    signal();
    if (changed.size || origin === 'reset') for (const listen of listeners) listen(changed, origin, move);
  }
  return {
    id,
    base,
    files,
    state,
    apply,
    signal,
    occupied,
    validate,
    get book() {
      return state.view.book;
    },
    selectBook(path) {
      if (path === state.view.book || !isNotebook(path) || files.get(path) == null) return;
      state.view.book = path;
      for (const listen of listeners) listen(new Map(), 'select');
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    write(path, value, origin) {
      apply(new Map([[path, value]]), origin);
    },
    move(from, to, origin) {
      if (!occupied(from) || to?.startsWith(from + '/')) throw Error(msg.createMode.invalidPath);
      if (to !== undefined && occupied(normalizePath(to))) throw Error(msg.createMode.alreadyExists);
      const changes = new Map();
      for (const [path, data] of files)
        if (path === from || path.startsWith(from + '/')) {
          if (to) {
            const dest = to + path.slice(from.length);
            changes.set(dest, data);
          }
          changes.set(path, undefined);
        }
      apply(changes, origin, to && { from, to });
    },
    reset() {
      state.view = {};
      const changed = new Set([...state.downloads.keys(), ...state.changes.keys()]);
      state.changes.clear();
      state.downloads.clear();
      state.approved?.clear();
      apply(new Map([...changed].map((path) => [path, base.get(path)])), 'reset');
    },
  };
}

export async function archiveWorkspace(workspace, exportNotebook = () => {}) {
  const files = new Map(workspace.files);
  for (const [path, data] of files)
    if (isNotebook(path) && data != null) files.set(path, (await exportNotebook(path)) ?? data);
  const { pack } = await import('../../resources/workshop/archive.mjs');
  return pack(files);
}

export async function downloadWorkspace(workspace, exportNotebook) {
  download(workspace.id + '.zip', await archiveWorkspace(workspace, exportNotebook));
}

export function removeWorkspace(id) {
  projects.delete(id);
  modified.delete(id);
  if (!modified.size) window.removeEventListener('beforeunload', warn);
}

export function installWorkspace(id, files, template = false) {
  const state = { base: files, changes: new Map(), downloads: new Map(), view: {}, imported: true, template };
  updateIndicator(id, state);
}

export function download(name, data) {
  const url = URL.createObjectURL(new Blob([data]));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
