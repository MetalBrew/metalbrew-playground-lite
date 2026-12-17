// Values are immutable UTF-8 strings, binary bytes or null (an empty directory).
export const mainFile = 'notebook.ipynb';
export const sourceText = source => Array.isArray(source) ? source.join('') : source;
const saved = new Map();
const chat = [];

function updateIndicator(id, state) {
  const dirty = !!(state.changes.size || chat.some(turn => turn.scene === id));
  if (dirty === saved.has(id)) return;
  if (dirty) saved.set(id, state); else saved.delete(id);
  if (saved.size) window.addEventListener('beforeunload', warn);
  else window.removeEventListener('beforeunload', warn);
  document.querySelectorAll('[data-scene="' + id + '"]').forEach(row => row.classList.toggle('has-work', dirty));
}

function clearChat() {
  chat.length = 0;
  for (const [id, state] of saved) updateIndicator(id, state);
}

const warn = event => { event.preventDefault(); event.returnValue = true; };

export function normalizePath(path) {
  if (!path || path.includes('\\') || path.includes('\0') || path.split('/').some(part => !part || part === '.' || part === '..' || part === '__pycache__')) throw Error('Invalid workspace path');
  return path;
}

export function equal(a, b) {
  return a === b || (a instanceof Uint8Array && b instanceof Uint8Array && a.length === b.length && a.every((v, i) => v === b[i]));
}

// Execution counts, rich outputs and folding belong to the live view.
export function documentSource(notebook) {
  return JSON.stringify({ ...notebook, cells: notebook.cells.map(cell => ({
    ...cell, source: sourceText(cell.source), ...(cell.cell_type === 'code' && { outputs: [], execution_count: null }),
  })) }, null, 2);
}

export function parseDocument(source) {
  const book = JSON.parse(source);
  const ids = new Set();
  if (!book?.metadata?.metalbrew?.id || !Array.isArray(book.cells) || !book.cells.every(cell => {
    if (!['code', 'markdown'].includes(cell.cell_type) || typeof sourceText(cell.source) !== 'string' ||
        !/^[\w-]{1,100}$/.test(cell.id || '') || ids.has(cell.id)) return false;
    ids.add(cell.id);
    cell.source = sourceText(cell.source);
    return true;
  })) throw Error('Invalid notebook cells');
  return book;
}

export function openWorkspace(id, base) {
  const state = saved.get(id) ?? { changes: new Map(), chat, view: {} };
  const files = new Map(base);
  for (const [path, value] of state.changes) {
    if (value === undefined) files.delete(path); else files.set(path, value);
  }
  const listeners = new Set();
  let recording;
  function signal() { updateIndicator(id, state); }
  function apply(changes, origin = 'user') {
    const next = new Map(files);
    for (const [path, value] of changes) {
      normalizePath(path);
      if (path === mainFile && origin !== 'editor' && origin !== 'markdown') {
        if (parseDocument(value).metadata.metalbrew.id !== id) throw Error('Notebook belongs to another example');
      }
      if (value === undefined) next.delete(path); else next.set(path, value);
    }
    for (const path of next.keys()) {
      let parent = path;
      while (parent.includes('/')) {
        parent = parent.slice(0, parent.lastIndexOf('/'));
        if (next.has(parent) && next.get(parent) !== null) throw Error('Not a directory: ' + parent);
      }
    }
    const changed = new Map();
    for (const [path, value] of changes) {
      const before = files.get(path);
      if (equal(before, value)) continue;
      if (recording && origin === 'agent') {
        const previous = recording.get(path);
        recording.set(path, { before: previous && equal(previous.after, before) ? previous.before : before, after: value });
      }
      if (value === undefined) files.delete(path); else files.set(path, value);
      if (equal(base.get(path), value)) state.changes.delete(path); else state.changes.set(path, value);
      changed.set(path, value);
    }
    signal();
    if (changed.size) for (const listen of listeners) listen(changed, origin);
  }
  return {
    id, files, state, apply, signal,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    write(path, value, origin) { apply(new Map([[path, value]]), origin); },
    move(from, to) {
      if (from === mainFile || to === mainFile || to?.startsWith(from + '/')) throw Error('Invalid destination');
      const changes = new Map();
      for (const [path, data] of files) if (path === from || path.startsWith(from + '/')) {
        if (to) {
          const dest = to + path.slice(from.length);
          if (files.has(dest)) throw Error('Already exists: ' + dest);
          changes.set(dest, data);
        }
        changes.set(path, undefined);
      }
      apply(changes);
    },
    begin() { recording = new Map(); },
    finish() {
      const diff = recording;
      recording = null;
      return diff;
    },
    undo(diff) {
      const conflicts = [...diff].filter(([path, change]) => !equal(files.get(path), change.after));
      if (conflicts.length) return conflicts.map(([path]) => path);
      try { apply(new Map([...diff].map(([path, change]) => [path, change.before]))); }
      catch { return [...diff.keys()]; }
      return [];
    },
    clearChat,
    reset() {
      recording = null;
      clearChat();
      state.view = {};
      apply(new Map([...state.changes.keys()].map(path => [path, base.get(path)])), 'reset');
    },
  };
}

export async function downloadWorkspace(workspace, notebook) {
  const files = new Map(workspace.files);
  files.set(mainFile, notebook);
  const { zipSync, strToU8 } = await import('fflate');
  const entries = Object.create(null);
  for (const [path, data] of files) {
    entries[path + (data === null ? '/' : '')] = typeof data === 'string' ? strToU8(data) : data ?? new Uint8Array();
  }
  download(workspace.id + '.zip', zipSync(entries, { level: 4 }));
}

export function download(name, data) {
  const url = URL.createObjectURL(new Blob([data]));
  const link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
