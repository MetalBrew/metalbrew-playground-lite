import { catalog, loadScene, sceneEntry } from '../scenes/index.js';
import { projects, directory } from './storage.js';
import { createProject } from './project.js';
import { activeProject } from './host.js';
import { normalizePath, openWorkspace, equal } from './workspace.js';
import { skills } from './skills.js';

export const scenes = catalog.flatMap(group => group.items).filter(scene => scene.notebook || scene.studio);
const raw = import.meta.glob([
  '../python/metalbrew_sdk/**/*.py', '../python/metalbrew_playground/**/*.py', '../python/*.pyi',
  '../../.agents/docs/{notebook-api,notebook-sdk,devices,sim2real-workcells,mobile-ui,shared-resources,head-stereo-camera}.md',
  '../scenes/D01_motion_generation/{robot,motion-design}.md', '../scenes/D01_motion_generation/studio/{speech-guide,minimax-guide}.md',
  '../scenes/D01_motion_generation/walzer/{guide.md,dahoam-fable.music.js,melange-astra.music.js,kanal-neon.music.js}',
  '../scenes/*/*/{intro.md,notebook.ipynb}', '../scenes/*/*.py', './reference/*.xml',
], { query: '?raw', import: 'default', eager: true });

export const reference = new Map(Object.entries(raw).map(([path, data]) => [
  path.replace('../python/', '/sdk/').replace('../../.agents/docs/', '/docs/')
    .replace('../scenes/', '/examples/').replace('./reference/', '/assets/'), data,
]));
for (const skill of skills) reference.set('/skills/' + skill.id + '/SKILL.md', skill.text);

export const cwd = () => '/workspace/' + directory();
export function absolute(path) {
  const key = path.startsWith('/') ? path : cwd() + '/' + path;
  return '/' + normalizePath(key.slice(1));
}
export async function resolveProject(id) {
  if (id === activeProject()?.id) return activeProject();
  if (sceneEntry(id)?.studio) return openWorkspace(id, new Map());
  if (sceneEntry(id)?.notebook) {
    const page = await loadScene(id);
    return id === activeProject()?.id ? activeProject() : createProject(page);
  }
  if (!/^[\w-]+$/.test(id) || sceneEntry(id)) throw Error('Invalid project ID');
  return openWorkspace(id, new Map());
}
export async function target(path) {
  const key = absolute(path);
  if (!key.startsWith('/workspace/')) throw Error('Read-only mount: ' + key);
  const [, , id, ...parts] = key.split('/');
  return { project: await resolveProject(id), path: normalizePath(parts.join('/')), key };
}
export async function tree() {
  const entries = new Map(reference);
  await Promise.all([...new Set([...scenes.map(s => s.id), ...projects.keys()])].map(async id => {
    const project = await resolveProject(id);
    for (const [path, value] of project.files) entries.set('/workspace/' + id + '/' + path, value);
  }));
  return entries;
}
export async function applyTree(before, after, signal) {
  const writes = new Map();
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    if (equal(before.get(key), after.get(key))) continue;
    if (!key.startsWith('/workspace/')) throw Error('Read-only mount: ' + key);
    const [, , id, ...parts] = key.split('/');
    const changes = writes.get(id) ?? new Map();
    changes.set(normalizePath(parts.join('/')), after.get(key));
    writes.set(id, changes);
  }
  const pending = await Promise.all([...writes].map(async ([id, changes]) => [await resolveProject(id), changes]));
  signal.throwIfAborted();
  for (const [project, changes] of pending) {
    for (const path of changes.keys()) {
      if (!equal(project.files.get(path), before.get('/workspace/' + project.id + '/' + path))) throw Error('Concurrent edit: ' + path);
    }
    project.validate(changes);
  }
  for (const [project, changes] of pending) project.apply(changes, 'agent');
}
