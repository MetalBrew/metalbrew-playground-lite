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

export const modelFolder = 'scene/models/';
async function modelSource(project) {
  const path = JSON.parse(project.files.get('playground.json')).scene;
  const template = project.files.get(path);
  if (typeof template !== 'string') throw Error('Missing ' + path);
  return expand(project, template, []);
}

async function expand(project, text, stack) {
  const includes = [...text.matchAll(/<include\s+file="([^"]+)"\s*\/>/g)];
  const parts = await Promise.all(
    includes.map(async ([, file]) => {
      if (stack.includes(file)) throw Error('Recursive include ' + file);

      const source = file.startsWith('/assets/')
        ? await models.get(file)?.()
        : project.files.get(modelFolder + file);
      if (typeof source !== 'string') throw Error('Missing ' + file);
      return expand(project, source.replace(/<\/?mujocoinclude>/g, ''), [...stack, file]);
    }),
  );
  let i = 0;
  return text.replace(/<include\s+file="[^"]+"\s*\/>/g, () => parts[i++]);
}

export async function robotTemplate(robot) {
  const file = robot.model === 'semi_lv1_lift' ? 'lift' : 'robot/' + robot.effector;
  const path = '/assets/models/' + file + '.xml';
  const xml = await models.get(path)();
  return expand(null, xml, [path]);
}

export async function modelInputs(project) {
  let xml = await modelSource(project);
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
