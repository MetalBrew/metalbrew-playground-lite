import { imports, resolveModule as resolve } from './reload.js';
import { randomUUID } from '../authoring/uuid.js';
import * as locale from '../locales/index.js';

const scripts = import.meta.glob('../scenes/*/scripts/**/*.{js,json}', { query: '?raw', import: 'default' });

export function scriptSources(id) {
  const root = '../scenes/' + id + '/scripts/';
  const sources = new Map();
  for (const [path, load] of Object.entries(scripts)) {
    if (path.startsWith(root)) sources.set('scene/scripts/' + path.slice(root.length), load);
  }
  return sources;
}

export async function loadSceneModule(files, name, resolveAsset) {
  const path = 'scene/scripts/' + name + '.js';
  if (!files.has(path)) return {};
  const modules = sceneModules(files, resolveAsset);
  try {
    return await modules.load(path);
  } finally {
    modules.dispose();
  }
}

const shared = import.meta.glob('../scenes/shared/**/*.js');
const libraries = {
  three: () => import('three'),
  'jolt-physics/wasm': () => import('jolt-physics/wasm'),
  '@lite/teleop/hand-skills.js': () => import('../teleop/hand-skills.js'),
  '@lite/rendering/indicator-glow.js': () => import('../rendering/indicator-glow.js'),
  '@lite/rendering/render-state.js': () => import('../rendering/render-state.js'),
  '@lite/ui/typography.js': () => import('../ui/typography.js'),
  '@lite/ui/choice-state.js': () => import('../ui/choice-state.js'),
  '@lite/ui/playback-controls.js': () => import('../ui/playback-controls.js'),
  '@lite/demos/recording-format.js': () => import('../demos/recording-format.js'),
  '@lite/locales/index.js': () => ({ sceneMessages: locale.sceneMessages, msg: locale.msg }),
};
for (const [path, load] of Object.entries(shared)) libraries[path.replace('../scenes/', '@lite/')] = load;

export async function validateScripts(files, previous) {
  if (previous && [...previous].every(([path, value]) => files.get(path) === value) &&
      ![...files.keys()].some(path => path.startsWith('scene/scripts/') && path.endsWith('.js') && !previous.has(path))) return;
  for (const [path, source] of files) {
    if (!path.startsWith('scene/scripts/') || !path.endsWith('.js')) continue;
    const { parse } = await import('acorn');
    if (typeof source !== 'string') throw Error('Invalid ' + path);
    try {
      const module = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
      for (const statement of module.body) {
        if (!statement.source) continue;
        const dep = resolve(path, statement.source.value);
        if (dep === '@lite/assets' || Object.hasOwn(libraries, dep)) continue;
        if (!dep.startsWith('scene/') || typeof files.get(dep) !== 'string')
          throw Error('Missing module ' + dep);
        if (dep.endsWith('.json')) JSON.parse(files.get(dep));
      }
    } catch (error) {
      throw Error(path + ' · ' + error.message);
    }
  }
}

export function sceneModules(files, resolveAsset) {
  const urls = new Map(),
    assets = new Map();
  const id = 'lite_' + randomUUID();
  const registry = (globalThis[id] = Object.create(null));
  function asset(path) {
    if (resolveAsset) return resolveAsset(path);
    if (!files.has('scene/assets/' + path)) throw Error('Missing scene/' + path);
    if (!assets.has(path)) {
      const type = path.endsWith('.svg') ? 'image/svg+xml' : '';
      assets.set(path, URL.createObjectURL(new Blob([files.get('scene/assets/' + path)], { type })));
    }
    return assets.get(path);
  }
  async function link(path, parents = []) {
    if (urls.has(path)) return urls.get(path);
    if (parents.includes(path)) throw Error('Circular scene import: ' + path);
    let source = files.get(path);
    if (typeof source === 'function') source = await source();
    if (path === '@lite/assets' || Object.hasOwn(libraries, path)) {
      const namespace = (registry[path] = path === '@lite/assets' ? { asset } : await libraries[path]());
      const ref = 'globalThis[' + JSON.stringify(id) + '][' + JSON.stringify(path) + ']';
      source = Object.keys(namespace)
        .map((key) =>
          key === 'default'
            ? 'export default ' + ref + '.default;'
            : 'export const ' + key + ' = ' + ref + '.' + key + ';',
        )
        .join('\n');
    } else if (path.endsWith('.json')) {
      source = 'export default ' + JSON.stringify(JSON.parse(source));
    } else {
      if (!path.startsWith('scene/') || !path.endsWith('.js')) throw Error('Unsupported module ' + path);
      if (typeof source !== 'string') throw Error('Missing module ' + path);
      let result = '',
        cursor = 0;
      for (const match of source.matchAll(imports)) {
        const name = match[2];
        const dep = resolve(path, name);
        const url = await link(dep, [...parents, path]);
        result += source.slice(cursor, match.index) + match[0].slice(0, -name.length - 1) + url + match[1];
        cursor = match.index + match[0].length;
      }
      source = result + source.slice(cursor);
    }
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    urls.set(path, url);
    return url;
  }
  return {
    asset,
    async load(path) {
      if (!files.has(path)) return {};
      return import(/* @vite-ignore */ await link(path));
    },
    dispose() {
      delete globalThis[id];
      for (const url of [...assets.values(), ...urls.values()]) URL.revokeObjectURL(url);
    },
  };
}
