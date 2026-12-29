import { restoreCapabilities } from './rua-capabilities.js';
import { locale } from '../locales/index.js';
import { documentSource, openWorkspace, projects } from './store.js';

export function createProject({ entry, notebook, pythonModules = {}, homes, resources }) {
  const mainFile = 'notebook.ipynb';
  const config = entry.config;
  const files = new Map([
    ['playground.json', JSON.stringify(config, null, 2)],
    ...Object.entries(homes).map(([lang, html]) => [config.home.replace('{lang}', lang), html]),
    [config.objects, '<mujoco>\n  <worldbody/>\n</mujoco>\n'],
    ...(resources ?? []),
  ]);
  if (notebook) files.set(mainFile, documentSource(notebook));
  for (const [name, source] of Object.entries(pythonModules)) {
    files.set('scene/' + name.replaceAll('.', '/') + '.py', source);
  }
  const project = openWorkspace(entry.id, files);
  if (!projects.has(entry.id)) restoreCapabilities(project);
  return project;
}

const documents = import.meta.glob(
  ['../scenes/*/*/notebook.ipynb', '../scenes/*/ui/home_*.html', '../scenes/*/ui/panel.css'],
  { query: '?raw', import: 'default' },
);
const python = import.meta.glob('../scenes/*/*.py', { query: '?raw', import: 'default' });
export async function readIntroduction(entry, { workspace = false } = {}) {
  const state = workspace && projects.get(entry.id);
  if (state?.base && entry.config.home) {
    const read = (path) => (state.changes.has(path) ? state.changes.get(path) : state.base.get(path));
    return { intro: read(entry.config.home.replace('{lang}', locale)), css: read('scene/ui/panel.css') };
  }
  const root = '../scenes/' + entry.id + '/ui/';
  const [intro, css] = await Promise.all([
    documents[root + 'home_' + locale + '.html'](),
    workspace && documents[root + 'panel.css']?.(),
  ]);
  return { intro, css };
}

export async function projectSources(entry) {
  const root = `../scenes/${entry.id}/`;
  const modules = Object.entries(python).filter(([path]) => path.startsWith(root));
  const [zh, en, source, ...files] = await Promise.all([
    documents[root + 'ui/home_zh.html'](),
    documents[root + 'ui/home_en.html'](),
    documents[root + locale + '/notebook.ipynb']?.(),
    ...modules.map(([, load]) => load()),
  ]);
  const pythonModules = Object.fromEntries(
    modules.map(([path], i) => [
      `metalbrew_playground.scenes.${entry.id}.${path.slice(root.length, -3)}`,
      files[i],
    ]),
  );
  return { entry, homes: { zh, en }, notebook: source && JSON.parse(source), pythonModules };
}
