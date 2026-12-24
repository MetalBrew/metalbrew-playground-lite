import { geometrySource, isCAD } from './geometry.js';
import { uniquePath } from './store.js';
import { Downloads } from '../scenes/downloads.js';
import robotFiles from '../notebook/robot-assets.json';

export const shared = new Set(robotFiles);
const templates = import.meta.glob('../notebook/templates/**/*.xml', { query: '?raw', import: 'default' });
const props = import.meta.glob('./props/*.xml', { query: '?raw', import: 'default', eager: true });
export const fragments = new Map(
  Object.entries(props).map(([name, value]) => [name.replace('./props/', '/assets/'), value]),
);
export const models = new Map(
  Object.entries(templates).map(([name, load]) => [
    name.replace('../notebook/templates/', '/assets/models/'),
    load,
  ]),
);

for (const name of shared) {
  models.set(
    '/assets/models/' + name,
    async () => (await new Downloads(() => {}).load(['models/' + name]))[0],
  );
}

export function modelFolder(key) {
  return key.endsWith('/hand') ? 'scene/models/hand/' : 'scene/models/';
}

export async function modelSource(project, key) {
  const path = JSON.parse(project.files.get('playground.json')).scene.replace(
    /^scene\/models\//,
    modelFolder(key),
  );
  const template = project.files.get(path);
  if (typeof template !== 'string') throw Error('Missing ' + path);
  async function expand(text, stack) {
    const includes = [...text.matchAll(/<include\s+file="([^"]+)"\s*\/>/g)];
    const parts = await Promise.all(
      includes.map(async ([, file]) => {
        if (stack.includes(file)) throw Error('Recursive include ' + file);
        const [name, selector] = file.split('#');
        const source = name.startsWith('/assets/')
          ? await models.get(name)?.()
          : project.files.get('scene/models/' + name);
        if (typeof source !== 'string') throw Error('Missing ' + name);
        if (selector) {
          const doc = new DOMParser().parseFromString(source, 'application/xml');
          const body = [...doc.querySelectorAll('body')].find(
            (node) => node.getAttribute('name') === selector,
          );
          if (!body) throw Error('Missing robot body ' + selector);
          return new XMLSerializer().serializeToString(body);
        }
        return expand(source.replace(/<\/?mujocoinclude>/g, ''), [...stack, file]);
      }),
    );
    let i = 0;
    return text.replace(/<include\s+file="[^"]+"\s*\/>/g, () => parts[i++]);
  }
  return expand(template, []);
}

export async function modelInputs(project, key) {
  let xml = await modelSource(project, key);
  const assets = new Map();
  const files = new Set([...xml.matchAll(/\bfile="([^"]+)"/g)].map((match) => match[1]));
  const names = await meshAssets(project, 'scene/', files, assets);
  xml = xml.replace(/\bfile="([^"]+)"/g, (_, file) => 'file="' + names.get(file) + '"');
  return { xml, assets };
}

const encoder = new TextEncoder();
export async function meshAssets(project, prefix, files, assets) {
  const names = new Map();
  await Promise.all(
    [...files].map(async (file) => {
      const path = prefix + file;
      let value = project.files.get(path);
      if (value == null) throw Error('Missing ' + path);
      let name = file;
      if (isCAD(path) || /\.(stl|glb)$/i.test(path)) {
        value = (await geometrySource(project, path)).text;
        name = uniquePath(file + '.obj', (candidate) => project.files.has(prefix + candidate));
      }
      names.set(file, name);
      assets.set(name, typeof value === 'string' ? encoder.encode(value) : value);
    }),
  );
  return names;
}
