import { coverPath, checkModel } from '../../resources/workshop/archive.mjs';
import { configuredEntry } from './config.js';
import { Downloads, manifest } from '../scenes/downloads.js';
import { scenes } from '../scenes/resources.js';
import { locale, msg } from '../locales/index.js';
import { ask } from '../ui/prompt.js';
import { projects, openWorkspace, parseDocument, isSceneScript } from './store.js';
import { createProject, projectSources } from './project.js';
import { modelFolder, modelInputs, shared } from './assets.js';
import { fileContent } from './filesystem.js';
import { associateModel, cache } from '../sandbox/cache.js';
import { moduleInputs, sameInputs, trackFiles, inputsMatch } from './reload.js';
import { projectPage } from '../sandbox/project.js';
import { scriptSources } from './modules.js';

const sources = import.meta.glob(['../scenes/*/ui/*.css', '../scenes/*/models/**/*.{xml,json}'], {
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
  const base = config.model;
  const [owner, ...parts] = base.split('/');
  const modelRoot = ['../scenes', owner, 'models', ...parts, ''].join('/');
  const uiRoot = '../scenes/' + id + '/ui/';
  const inputs = scriptSources(id);
  for (const [path, load] of Object.entries(sources)) {
    if (path.startsWith(modelRoot)) inputs.set(modelFolder + path.slice(modelRoot.length), load);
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
  <option timestep="0.001" tolerance="1e-10" solver="Newton" iterations="100" integrator="discrete"/>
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

  const { camera, detailCamera, resources: visual } = scenes[base];
  const cover = manifest['scenes/' + id + '/gallery.webp']
    ? 'scenes/' + id + '/gallery.webp'
    : 'scenes/' + base + '/gallery.webp';
  if (manifest[cover]) resources.set(cover, coverPath);
  files.set(
    modelFolder + 'camera.json',
    JSON.stringify({ camera: config.camera ?? camera, detailCamera }, null, 2),
  );
  const src = 'scenes/' + base + '/';
  const physics = config.mode === 'dynamics' ? 'notebook/physics.json' : src + 'physics.json';
  resources.set(physics, modelFolder + 'robot.json');
  resources.set(src + 'scene.gltf', modelFolder + 'scene.gltf');
  for (const path of visual.slice(1)) {
    const file = path.split('/').at(-1);
    if (!shared.has(file))
      resources.set(path, 'scene/assets/' + (file.endsWith('.bin') ? 'meshes/' : 'textures/') + file);
  }
  for (const file of modelFiles.get(src) ?? []) {
    if (/^(preview|gallery|highlight)/.test(file)) continue;
    const path = src + file;
    if (/\.(webp|png|jpg|txt)$/.test(file)) resources.set(path, 'scene/assets/' + file);
    if (config.resources?.includes(file)) resources.set(path, modelFolder + file);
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
        item.uri = shared.has(name) ? '/assets/models/' + name : '../' + file.slice(6);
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

export async function physicsInputs(project, scene) {
  const { files } = project;

  const values = {};
  for (const [path, value] of files) {
    if (
      !path.startsWith(modelFolder) ||
      path.slice(modelFolder.length).includes('/') ||
      !path.endsWith('.json')
    )
      continue;
    values[path.slice(modelFolder.length, -5)] = JSON.parse(value);
  }
  const { robot: physics, ...resources } = values;
  if (!physics) throw Error('Missing ' + modelFolder + 'robot.json');
  const modules = scripts(files);
  for (const [path, value] of files) {
    if (path.startsWith('scene/scripts/') && path.endsWith('.json')) modules.set(path, value);
  }
  return {
    ...(scene ?? (await modelInputs(project))),
    meta: physics,
    resources,
    scripts: modules,
  };
}

const assemblies = cache(48 * 1024 ** 2);

async function assembledPhysics(id, files, config) {
  const previous = assemblies.get(id);
  // Only these manifest fields affect MJCF assembly. A new home or a visual
  // layer must not invalidate the compiled model.
  const { scene: world, objects, mode, robots } = config;
  const manifest = JSON.stringify({ scene: world, objects, mode, robots });
  const snapshot = new Map(files);
  snapshot.set('playground.json', manifest);
  if (previous && inputsMatch(previous.inputs, snapshot)) return previous;
  const project = trackFiles(snapshot);
  const { prepareScene } = await import('./scene.js');
  const scene = await prepareScene(project, config.objects);
  const result = { inputs: project.inputs, scene, key: {} };
  const size =
    scene.xml.length * 2 + [...scene.assets.values()].reduce((sum, data) => sum + data.byteLength, 0);
  assemblies.put(id, result, size);
  return result;
}

export async function loadProject(base, report, { demo = false, current, previous } = {}) {
  const project = current?.id === base.id ? current : await projectFor(base, report);
  const { files } = project;
  const snapshot = new Map(files);
  const entry = configuredEntry(base, snapshot.get('playground.json'));
  if (!(await authorizeModules(project, snapshot))) throw Error(msg.createMode.interrupted);
  const panelInputs = moduleInputs(snapshot, 'index');
  const html = snapshot.get(entry.config.home.replace('{lang}', locale));
  if (typeof html === 'string' && html.includes('assets/'))
    for (const [path, value] of snapshot)
      if (path.startsWith('scene/assets/') && html.includes(path.slice(6))) panelInputs.set(path, value);
  // An unchanged panel with no command needs no extra realm. A real command
  // starts fresh on every reset, including module-level variables and timers.
  const skipCommand = !previous?.sceneCommand && sameInputs(previous?.panelInputs, panelInputs);
  const pageTask = projectPage(snapshot, demo, entry.config.rendering, skipCommand);
  const prepared = demo ? null : assembledPhysics(project.id, snapshot, entry.config);
  let modules;
  try {
    [modules] = await Promise.all([pageTask, prepared]);
  } catch (error) {
    void pageTask.then(
      (page) => page.disposeModules(),
      () => {},
    );
    throw error;
  }
  try {
    const camera = JSON.parse(snapshot.get(modelFolder + 'camera.json'));
    const page = {
      ...modules,
      panelInputs,
      project,
      entry,
      camera,
      css: snapshot.get('scene/ui/panel.css'),
    };
    if (demo) {
      const info = JSON.parse(snapshot.get(entry.config.demo));
      const intro = snapshot.get(entry.config.home.replace('{lang}', locale));
      return { ...page, info, intro, bytes: snapshot.get(info.file) };
    }
    const { scene, key } = await prepared;
    const physics = await physicsInputs({ files: snapshot }, scene);
    associateModel(physics, key);
    const visualInputs = moduleInputs(snapshot, 'visual');
    checkWorkspaceModel(snapshot, entry.config.mode, physics, camera, visualInputs);
    return {
      ...page,
      visualInputs,
      assembly: key,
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
    modules.disposeModules();
    throw error;
  }
}

function visualFile(uri) {
  const name = uri.split('/').at(-1);
  if (uri === '/assets/models/' + name && shared.has(name)) return { shared: 'models/' + name };
  return { local: new URL(uri, 'https://lite/' + modelFolder).pathname.slice(1) };
}

export function checkWorkspaceModel(files, mode, physics, camera, inputs) {
  const gltf = modelFolder + 'scene.gltf';
  const doc = JSON.parse(files.get(gltf));
  inputs?.set(gltf, files.get(gltf));
  checkModel(mode, modelFolder, physics.meta, camera, doc);
  for (const { uri, byteLength } of [...doc.buffers, ...(doc.images ?? [])]) {
    if (!uri) continue;
    const path = visualFile(uri);
    if (path.shared) continue;
    const data = files.get(path.local);
    inputs?.set(path.local, data);
    if (!data || (byteLength && data.length < byteLength)) throw Error('Missing or incomplete ' + path.local);
  }
}

function environmentBuffers(doc) {
  const buffers = new Set();
  for (const node of doc.nodes) {
    const { robot, name } = node.extras ?? {};
    if (robot && name !== 'base_link' && !name?.startsWith('held/')) {
      delete node.children;
    }
  }
  function visit(index) {
    const node = doc.nodes[index];
    for (const child of node.children ?? []) visit(child);
    if (node.mesh == null) return;
    for (const primitive of doc.meshes[node.mesh].primitives) {
      for (const accessor of [primitive.indices, ...Object.values(primitive.attributes)]) {
        if (accessor == null) continue;
        const view = doc.bufferViews[doc.accessors[accessor].bufferView];
        buffers.add((view.extensions?.EXT_meshopt_compression ?? view).buffer);
      }
    }
  }
  for (const root of doc.scenes[doc.scene ?? 0].nodes) visit(root);
  return [...buffers].map((i) => doc.buffers[i]);
}

export async function visualInputs(page, downloads) {
  const { files } = page.project;
  let gltf = files.get(modelFolder + 'scene.gltf');
  const doc = JSON.parse(gltf);
  const urls = new Map(),
    sources = new Map();
  const live = page.physics && page.entry.config.mode === 'workcell';
  const buffers = live ? environmentBuffers(doc) : doc.buffers;
  if (live) gltf = JSON.stringify(doc);
  const paths = new Set([...buffers, ...(doc.images ?? [])].map((item) => item.uri).filter(Boolean));
  await Promise.all(
    [...paths].map(async (uri) => {
      const path = visualFile(uri);
      const bytes = path.shared ? (await downloads.load([path.shared]))[0] : files.get(path.local);
      if (bytes == null) throw Error('Missing ' + uri);
      sources.set(uri, path.shared ?? bytes);
      urls.set(uri, typeof bytes === 'string' ? encode.encode(bytes) : bytes);
    }),
  );
  return { gltf, urls, sources, extension: page.visual };
}
