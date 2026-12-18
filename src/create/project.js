import { documentSource, openWorkspace, sourceText } from './workspace.js';

// Resolve Lite helpers from their original sources. The SDK, kernel, wheels and
// simulation assets stay in the runtime and are never copied into a project.
const sources = import.meta.glob(['../python/metalbrew_playground/**/*.py', '!../python/metalbrew_playground/notebook/**'], { query: '?raw', import: 'default', eager: true });
const libraries = new Map(Object.entries(sources).map(([path, source]) => [path.slice('../python/'.length), source]));

export function createProject({ notebook, pythonModules }) {
  const mainFile = 'notebook.ipynb';
  const files = new Map([[mainFile, documentSource(notebook)]]);
  function include(name) {
    const path = name.replaceAll('.', '/');
    const file = libraries.has(path + '.py') ? path + '.py' : path + '/__init__.py';
    if (!libraries.has(file) || files.has(file)) return;
    files.set(file, libraries.get(file));
    imports(file, libraries.get(file));
  }
  function imports(file, source) {
    const pkg = file.split('/').slice(0, -1);
    for (const [, module] of source.matchAll(/^\s*(?:from|import)\s+([\w.]+)/gm)) {
      const relative = module.match(/^\.+/)?.[0].length || 0;
      const name = relative ? [...pkg.slice(0, pkg.length - relative + 1), module.slice(relative)].join('.') : module;
      const parts = name.split('.');
      for (let i = 1; i <= parts.length; i++) include(parts.slice(0, i).join('.'));
    }
  }
  for (const [name, source] of Object.entries(pythonModules)) {
    const file = name.replaceAll('.', '/') + '.py';
    const parts = name.split('.');
    for (let i = 1; i < parts.length; i++) include(parts.slice(0, i).join('.'));
    files.set(file, source);
    imports(file, source);
  }
  for (const cell of notebook.cells) if (cell.cell_type === 'code') imports(mainFile, sourceText(cell.source));
  return openWorkspace(notebook.metadata.metalbrew.id, files);
}
