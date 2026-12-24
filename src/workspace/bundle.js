import { coverPath, checkModel } from '../../resources/workshop/archive.mjs';
import { configuredEntry, modelKey } from './config.js';
import { Downloads, manifest } from '../scenes/downloads.js';
import { scenes } from '../scenes/resources.js';
import { locale, msg } from '../locales/index.js';
import { ask } from '../ui/prompt.js';
import { projects, openWorkspace, parseDocument, isSceneScript } from './store.js';
import { createProject, projectSources } from './project.js';
import { modelFolder, modelInputs, shared } from './assets.js';
import { fileContent } from './filesystem.js';
import { sceneModules, scriptSources } from './modules.js';

const sources = import.meta.glob(['../scenes/*/ui/*.css', '../scenes/*/models/**/*.xml'], {
  query: '?raw',
  import: 'default',
});
const modelFiles = new Map();
for (const key of Object.keys(manifest)) {
  if (!key.startsWith('scenes/')) continue;
  const root = key.slice(0, key.lastIndexOf('/') + 1);
  if (!modelFiles.has(root)) modelFiles.set(root, []);
  modelFiles.get(root).push(key.slice(root.length));
}
const decode = new TextDecoder();
const encode = new TextEncoder();
export const binaries = (path) => /\.(bin|webp|png|jpg|mbxr|gz)$/i.test(path);

async function seed(entry, report) {
  const { config, id } = entry;
  const files = new Map(),
    resources = new Map();
  const variants = config.effectors ?? [undefined];
  const base = config.model;
  const [owner, ...parts] = base.split('/');
  const modelRoot = ['../scenes', owner, 'models', ...parts, ''].join('/');
  const uiRoot = '../scenes/' + id + '/ui/';
  const inputs = scriptSources(id);
  for (const [path, load] of Object.entries(sources)) {
    if (path.startsWith(modelRoot)) inputs.set('scene/models/' + path.slice(modelRoot.length), load);
    if (path.startsWith(uiRoot)) inputs.set('scene/ui/' + path.slice(uiRoot.length), load);
  }
  const tasks = [...inputs].map(async ([path, load]) => files.set(path, await load()));
  const assets = 'scenes/' + base + '/assets/';
  for (const file of modelFiles.get(assets) ?? []) resources.set(assets + file, 'scene/assets/' + file);
  if (config.mode === 'dynamics') {
    files.set(
      config.scene,
      `<mujoco>
  <compiler angle="radian"/>
  <option tolerance="1e-10" integrator="implicit" iterations="150"/>
  <worldbody>
    <geom name="floor" size="0 0 0.01" type="plane" contype="2" conaffinity="63" priority="1" friction="0.6"/>
    <light name="overhead" pos="0 0 2.5" type="directional"/>
  </worldbody>
</mujoco>
`,
    );
  }
  if (config.demo) {
    for (const file of ['demo.json', 'demo.mbxr'])
      resources.set('scenes/' + id + '/teleop/' + file, 'scene/teleop/' + file);
  }
  for (const effector of variants) {
    const key = modelKey(config, effector);
    const folder = modelFolder(key);
    const { camera, detailCamera, preview } = scenes[key];
    if (entry.preview === key && manifest[preview]) resources.set(preview, coverPath);
    files.set(
      folder + 'camera.json',
      JSON.stringify({ camera: config.camera ?? camera, detailCamera }, null, 2),
    );
    const src = 'scenes/' + key + '/';
    const physics = config.mode === 'dynamics' ? 'notebook/physics.json' : src + 'physics.json';
    resources.set(physics, folder + 'robot.json');
    resources.set(src + 'scene.gltf', folder + 'scene.gltf');
    for (const path of scenes[key].resources.slice(1)) {
      const file = path.split('/').at(-1);
      if (!shared.has(file))
        resources.set(path, 'scene/assets/' + (file.endsWith('.bin') ? 'meshes/' : 'textures/') + file);
    }
    for (const file of modelFiles.get(src) ?? []) {
      if (/^(preview|gallery|highlight)/.test(file)) continue;
      const path = src + file;
      if (/\.(webp|png|jpg|txt)$/.test(file)) resources.set(path, 'scene/assets/' + file);
      if (config.resources?.includes(file)) resources.set(path, folder + file);
    }
  }
  for (const file of config.assets ?? []) resources.set(file, 'scene/assets/' + file.split('/').at(-1));
  const downloads = new Downloads(report);
  const keys = [...resources.keys()];
  for (const key of keys) report({ key, loaded: 0, size: manifest[key].size });
  const [data, profile] = await Promise.all([
    downloads.load(keys),
    config.mode === 'workcell' &&
      downloads.load(['notebook/physics.json']).then(() => downloads.json('notebook/physics.json')),
    ...tasks,
  ]);
  keys.forEach((key, i) => {
    const path = resources.get(key);
    let value = binaries(path)
      ? data[i]
      : key.startsWith(assets)
        ? fileContent(data[i])
        : decode.decode(data[i]);
    if (path.endsWith('.json')) {
      const robot = JSON.parse(value);
      if (profile && path.endsWith('/robot.json'))
        robot.torque_limits = Object.fromEntries(
          profile.joints.map((name, i) => [name, profile.torque_limits[i]]),
        );
      value = JSON.stringify(robot, null, 2);
    }
    if (path.endsWith('.gltf')) {
      const gltf = JSON.parse(value);
      for (const item of [...gltf.buffers, ...(gltf.images ?? [])]) {
        if (!item.uri) continue;
        const name = item.uri.split('/').at(-1);
        const file = resources.get(new URL(item.uri, 'https://lite/' + key).pathname.slice(1));
        item.uri = shared.has(name)
          ? '/assets/models/' + name
          : (path.includes('/hand/') ? '../../' : '../') + file.slice(6);
      }
      value = JSON.stringify(gltf, null, 2);
    }
    files.set(path, value);
  });
  return files;
}

const pending = new Map();
export async function projectFor(entry, report = () => {}) {
  const state = projects.get(entry.id);
  if (state?.base) return openWorkspace(entry.id, state.base);
  if (!pending.has(entry.id)) {
    pending.set(
      entry.id,
      Promise.all([projectSources(entry), seed(entry, report)]).finally(() => pending.delete(entry.id)),
    );
  }
  const [page, resources] = await pending.get(entry.id);
  return createProject({ ...page, resources });
}

function scripts(files) {
  return new Map([...files].filter(([path]) => isSceneScript(path)));
}

async function authorizeModules({ files, state, base }, snapshot) {
  const source = scripts(snapshot);
  const changed = [...source].filter(
    ([path, value]) => value !== base.get(path) && value !== state.approved?.get(path),
  );
  if (!changed.length) return true;
  if (
    !(await ask(msg.createMode.trustCode, msg.createMode.trustHint, msg.createMode.runTrusted, {
      source: changed.map(([path]) => path).join('\n'),
    }))
  )
    return false;
  const current = scripts(files);
  if (source.size !== current.size || [...source].some(([path, value]) => current.get(path) !== value))
    return false;
  state.approved = source;
  return true;
}

export async function physicsInputs(project, key) {
  const { files } = project;
  const folder = modelFolder(key);
  const values = {};
  for (const [path, value] of files) {
    if (!path.startsWith(folder) || path.slice(folder.length).includes('/') || !path.endsWith('.json'))
      continue;
    values[path.slice(folder.length, -5)] = JSON.parse(value);
  }
  const { robot: physics, ...resources } = values;
  if (!physics) throw Error('Missing ' + folder + 'robot.json');
  const modules = scripts(files);
  for (const [path, value] of files) {
    if (path.startsWith('scene/scripts/') && path.endsWith('.json')) modules.set(path, value);
  }
  const other = files.get(modelFolder(key.endsWith('/hand') ? '' : '/hand') + 'robot.json');
  return {
    ...(await modelInputs(project, key)),
    meta: physics,
    alternate: other && JSON.parse(other),
    resources,
    scripts: modules,
  };
}

export async function loadProject(base, report, { demo = false, current } = {}) {
  const project = current?.id === base.id ? current : await projectFor(base, report);
  const { files } = project;
  const snapshot = new Map(files);
  const entry = configuredEntry(base, snapshot.get('playground.json'));
  if (!(await authorizeModules(project, snapshot))) throw Error(msg.createMode.interrupted);
  const modules = sceneModules(snapshot);
  try {
    const code = await modules.load('scene/scripts/index.js');
    const visual = await modules.load('scene/scripts/visual.js');
    const camera = JSON.parse(snapshot.get(modelFolder(entry.preview) + 'camera.json'));
    const page = {
      ...code,
      project,
      entry,
      camera,
      visual,
      asset: modules.asset,
      css: snapshot.get('scene/ui/panel.css'),
      disposeModules: modules.dispose,
    };
    if (demo) {
      const info = JSON.parse(snapshot.get(entry.config.demo));
      const { default: purify } = await import('dompurify');
      const intro = purify.sanitize(snapshot.get(entry.config.home.replace('{lang}', locale)));
      const rows = (await modules.load('scene/scripts/demo-status.js')).default;
      const hooks = (await modules.load('scene/scripts/recording.js')).default;
      return { ...page, info, intro, rows, hooks, bytes: snapshot.get(info.file) };
    }
    const physics = await physicsInputs({ files: snapshot, base: project.base }, entry.preview);
    const { prepareScene } = await import('./scene.js');
    Object.assign(
      physics,
      await prepareScene({ files: snapshot }, entry.config.objects, entry.preview, physics),
    );
    return {
      ...page,
      notebook: project.book && parseDocument(files.get(project.book)),
      physics,
      needsReload(includeObjects = false) {
        const dependency = (path) =>
          path !== coverPath &&
          path.startsWith('scene/') &&
          !/\.(html|ipynb|py)$/.test(path) &&
          (includeObjects || path !== entry.config.objects);
        for (const [path, value] of files) if (dependency(path) && value !== snapshot.get(path)) return true;
        for (const path of snapshot.keys()) if (!files.has(path) && dependency(path)) return true;
        return false;
      },
    };
  } catch (error) {
    modules.dispose();
    throw error;
  }
}

export function visualFile(key, uri) {
  const name = uri.split('/').at(-1);
  if (uri === '/assets/models/' + name && shared.has(name)) return { shared: 'models/' + name };
  return { local: new URL(uri, 'https://lite/' + modelFolder(key)).pathname.slice(1) };
}

export function checkWorkspaceModel(files, key, mode, physics, camera) {
  const folder = modelFolder(key);
  const doc = JSON.parse(files.get(folder + 'scene.gltf'));
  checkModel(mode, folder, physics.meta, camera, doc);
  for (const { uri, byteLength } of [...doc.buffers, ...(doc.images ?? [])]) {
    if (!uri) continue;
    const path = visualFile(key, uri);
    if (path.shared) continue;
    const data = files.get(path.local);
    if (!data || (byteLength && data.length < byteLength)) throw Error('Missing or incomplete ' + path.local);
  }
}

export async function visualInputs(page, key, downloads) {
  const { files } = page.project;
  const gltf = files.get(modelFolder(key) + 'scene.gltf');
  const doc = JSON.parse(gltf);
  const urls = new Map();
  const paths = new Set([...doc.buffers, ...(doc.images ?? [])].map((item) => item.uri).filter(Boolean));
  await Promise.all(
    [...paths].map(async (uri) => {
      const path = visualFile(key, uri);
      const bytes = path.shared ? (await downloads.load([path.shared]))[0] : files.get(path.local);
      if (bytes == null) throw Error('Missing ' + uri);
      urls.set(uri, typeof bytes === 'string' ? encode.encode(bytes) : bytes);
    }),
  );
  return { gltf, urls, extension: page.visual };
}
