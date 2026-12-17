import { equal, mainFile, normalizePath, parseDocument } from './workspace.js';

const root = '/workspace';
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
export function fileContent(bytes) {
  try { return bytes.includes(0) ? bytes : decoder.decode(bytes); }
  catch { return bytes; }
}

// Only mirror the project tree. Never enumerate package caches or follow links.
export function createFilesystem(py) {
  const fs = py.FS;
  let mirror = new Map(), invalidate = false;
  const stamps = new Map();
  const stamp = stat => [stat.ino, stat.size, +stat.mtime, +stat.ctime].join('/');
  function remove(path) {
    const stat = fs.lstat(path);
    if (fs.isDir(stat.mode)) {
      for (const name of fs.readdir(path)) if (name !== '.' && name !== '..') remove(path + '/' + name);
      fs.rmdir(path);
    } else fs.unlink(path);
  }
  function write(path, data) {
    normalizePath(path);
    stamps.delete(path);
    const target = root + '/' + path;
    let parent = root;
    for (const part of path.split('/').slice(0, -1)) {
      parent += '/' + part;
      if (!fs.analyzePath(parent, true).exists) {
        if (data === undefined) return;
        fs.mkdir(parent);
      }
      if (!fs.isDir(fs.lstat(parent).mode)) throw Error('Invalid folder: ' + parent);
    }
    if (fs.analyzePath(target, true).exists) {
      if (data === null && fs.isDir(fs.lstat(target).mode)) return;
      remove(target);
    }
    if (data === null) fs.mkdir(target);
    else if (data !== undefined) fs.writeFile(target, data);
    else while (parent !== root && !mirror.has(parent.slice(root.length + 1)) && fs.readdir(parent).length === 2) {
      fs.rmdir(parent);
      parent = parent.slice(0, parent.lastIndexOf('/'));
    }
  }
  function refresh() {
    if (!invalidate) return;
    invalidate = false;
    py.runPython(`
def _refresh():
    import importlib, sys
    expired = []
    for name, module in list(sys.modules.items()):
        path = getattr(module, '__file__', None) or ''
        # Inspect cached namespace paths without asking Python to re-import parents.
        locations = getattr(module, '__path__', ()) if not path else ()
        paths = getattr(locations, '_path', locations) or ()
        if str(path).startswith('/workspace/') or any(str(p).startswith('/workspace/') for p in paths):
            expired.append(name)
    for name in expired:
        sys.modules.pop(name, None)
    importlib.invalidate_caches()
_refresh()
del _refresh
`);
  }
  function sync(changes) {
    // Delete descendants first, including when a directory is replaced by a file.
    const removed = [...changes].filter(([, data]) => data === undefined);
    removed.sort(([a], [b]) => b.length - a.length);
    const ordered = removed.concat([...changes].filter(([, data]) => data !== undefined));
    for (const [path, data] of ordered) {
      if (equal(mirror.get(path), data)) continue;
      write(path, data);
      if (data === undefined) mirror.delete(path); else mirror.set(path, data);
      if (path.endsWith('.py')) invalidate = true;
    }
    refresh();
  }
  return {
    mount(files) {
      fs.chdir('/home/pyodide');
      if (fs.analyzePath(root, true).exists) remove(root);
      fs.mkdir(root);
      fs.chdir(root);
      py.runPython("import sys; sys.dont_write_bytecode = True; sys.path[:] = ['/workspace'] + [p for p in sys.path if p != '/workspace']");
      mirror = new Map();
      stamps.clear();
      invalidate = true;
      sync(files);
    },
    sync,
    collect() {
      const next = new Map(), changes = new Map();
      function scan(dir) {
        const names = fs.readdir(root + '/' + dir).filter(name => !['.', '..', '__pycache__'].includes(name));
        if (dir && (!names.length || mirror.has(dir.slice(0, -1)))) next.set(dir.slice(0, -1), null);
        for (const name of names) {
          const path = dir + name, target = root + '/' + path;
          normalizePath(path);
          const stat = fs.lstat(target);
          if (fs.isDir(stat.mode)) scan(path + '/');
          else if (fs.isFile(stat.mode)) {
            const key = stamp(stat);
            const cached = mirror.has(path) && stamps.get(path) === key;
            next.set(path, cached ? mirror.get(path) : fileContent(fs.readFile(target)));
            if (+stat.mtime < Date.now() - 1) stamps.set(path, key);
            else stamps.delete(path);
          }
        }
      }
      scan('');
      if (!equal(next.get(mainFile), mirror.get(mainFile))) {
        try {
          if (parseDocument(next.get(mainFile)).metadata.metalbrew.id !== parseDocument(mirror.get(mainFile)).metadata.metalbrew.id) throw Error();
        }
        catch { write(mainFile, mirror.get(mainFile)); throw Error('Invalid or missing notebook.ipynb'); }
      }
      for (const path of new Set([...next.keys(), ...mirror.keys()])) {
        if (equal(mirror.get(path), next.get(path))) continue;
        changes.set(path, next.get(path));
        if (!next.has(path)) stamps.delete(path);
        if (path.endsWith('.py')) invalidate = true;
      }
      mirror = next;
      return changes;
    },
  };
}
