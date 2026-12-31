import { fragments, models } from '../workspace/assets.js';
import { entries as builtins, sceneEntry, workshop } from '../scenes/index.js';
import { directory } from './storage.js';
import { projectFor } from '../workspace/bundle.js';
import { activeProject } from './host.js';
import { projects, normalizePath, openWorkspace, equal } from '../workspace/store.js';
import { update } from '../workspace/filesystem.js';
import { skills } from './skills.js';

export const scenes = () =>
  [...builtins, ...workshop.items].filter((scene) => scene.workspace || scene.studio);
const guides = import.meta.glob(
  [
    '../scenes/D01_motion_generation/{robot,motion-design}.md',
    '../scenes/D01_motion_generation/studio/{speech-guide,minimax-guide}.md',
    '../scenes/D01_motion_generation/walzer/{guide.md,dahoam-fable.music.js,melange-astra.music.js,kanal-neon.music.js,ridge-wind.music.js}',
  ],
  { query: '?raw', import: 'default', eager: true },
);
export const reference = new Map(
  Object.entries(guides).map(([path, data]) => [path.replace('../scenes/', '/examples/'), data]),
);
for (const [name, text] of fragments) reference.set(name, text);
reference.set(
  '/assets/index.json',
  JSON.stringify(['/assets/icons/index.txt', ...fragments.keys(), ...models.keys()], null, 2),
);
for (const skill of skills) reference.set('/skills/' + skill.id + '/SKILL.md', skill.text);

const documents = import.meta.glob(
  [
    '../ui/home.css',
    '../sdk/**/*.{py,jsonl}',
    '../python/metalbrew_playground/**/*.py',
    '../python/metalbrew_harness/{views,workspace}.py',
    '../python/*.{pyi,py,jsonl}',
    './docs/**/*.md',
    '../scenes/*/scripts/**/*.{js,json}',
    '../scenes/shared/**/*.js',
    '../scenes/*/ui/*.{html,css}',
    '../scenes/*/notebooks/*/notebook.ipynb',
    '../scenes/*/{tasks,panels}/**/*.{py,js,html,css,json,svg,md}',
    '../scenes/*/playground.json',
  ],
  { query: '?raw', import: 'default', exhaustive: true },
);
export const lazyFiles = new Map(
  Object.entries(documents).map(([path, load]) => [
    path
      .replace('../ui/home.css', '/docs/home.css')
      .replace('../python/', '/sdk/')
      .replace('../sdk/', '/sdk/')
      .replace('./docs/', '/docs/')
      .replace('../scenes/', '/examples/'),
    path.startsWith('./docs/')
      ? async () =>
          (await load())
            .replaceAll('](../../python/', '](/sdk/')
            .replaceAll('](../../sdk/', '](/sdk/')
            .replaceAll('](../../scenes/', '](/examples/')
            .replaceAll('](../../ui/home.css)', '](/docs/home.css)')
            .replaceAll('](../skills/', '](/skills/')
      : load,
  ]),
);

export const cwd = (folder = directory()) => '/workspace/' + folder;
export function absolute(path, folder) {
  const key = path.startsWith('/') ? path : cwd(folder) + '/' + path;
  return '/' + normalizePath(key.slice(1));
}
export async function resolveProject(id) {
  if (id === activeProject()?.id) return activeProject();
  if (sceneEntry(id)?.studio) {
    const base =
      projects.get(id)?.base ??
      (id === 'D01_motion_generation'
        ? (await import('../scenes/D01_motion_generation/studio/library.js')).libraryBase()
        : id === 'D04_roleplay'
          ? (await import('../scenes/D04_roleplay/projects.js')).libraryBase()
          : new Map());
    return openWorkspace(id, base);
  }
  if (sceneEntry(id)?.workspace) {
    return projectFor(sceneEntry(id));
  }
  if (!/^[\w-]+$/.test(id) || sceneEntry(id)) throw Error('Invalid project ID');
  return openWorkspace(id, new Map());
}
export async function target(path, folder) {
  const key = absolute(path, folder);
  if (!key.startsWith('/workspace/')) throw Error('Read-only mount: ' + key);
  const [, , id, ...parts] = key.split('/');
  return { project: await resolveProject(id), path: normalizePath(parts.join('/')), key };
}

export async function tree(prefix = '/', { listOnly = false, folder = directory() } = {}) {
  const entries = new Map(reference);
  const pending = [];
  for (const [path, load] of lazyFiles) {
    if (!path.startsWith(prefix)) continue;
    if (listOnly) entries.set(path, null);
    else pending.push(load().then((data) => entries.set(path, data)));
  }
  const ids = new Set([activeProject()?.id, folder, ...projects.keys()]);
  for (const id of ids) {
    if (!id) continue;
    const root = '/workspace/' + id + '/';
    if (!root.startsWith(prefix) && !prefix.startsWith(root)) continue;
    pending.push(
      resolveProject(id).then((project) => {
        for (const [path, value] of project.files) entries.set(root + path, value);
      }),
    );
  }
  await Promise.all(pending);
  return entries;
}
export async function applyTree(before, changes, signal, writable) {
  const writes = new Map();
  for (const [key, value] of changes) {
    if (!key.startsWith('/workspace/')) throw Error('Read-only mount: ' + key);
    const [, , id, ...parts] = key.split('/');
    writable(id);
    if (!writes.has(id)) writes.set(id, new Map());
    writes.get(id).set(normalizePath(parts.join('/')), value);
  }
  const pending = await Promise.all(
    [...writes].map(async ([id, changes]) => [await resolveProject(id), changes]),
  );
  signal.throwIfAborted();
  for (const [project, changes] of pending) {
    writable(project.id);
    for (const path of changes.keys()) {
      if (!equal(project.files.get(path), before.get('/workspace/' + project.id + '/' + path)))
        throw Error('Concurrent edit: ' + path);
    }
    project.validate(changes);
  }
  for (const [project, changes] of pending) project.apply(changes, 'agent');
  update(before, changes);
}
