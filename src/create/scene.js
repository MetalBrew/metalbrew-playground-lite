import { normalizePath } from './workspace.js';
import { renderEnvironment } from '../notebook/environment-view.js';
import { observe } from './observation.js';

const templates = import.meta.glob('../notebook/templates/*.xml', { query: '?raw', import: 'default' });
export const sceneManifest = '.playground/scene.json';
export const templateFor = entry => entry.notebook.workcell ? 'table' : entry.notebook.mode === 'kinematic' ? 'hand' : 'lift';
const elements = new Set(['mujoco','asset','texture','mesh','material','worldbody','body','geom','joint','freejoint','inertial','site','light','camera','equality','weld','connect','distance','contact','exclude','pair']);
export async function prepareScene(project, path, model) {
  const source = project.files.get(normalizePath(path));
  if (typeof source !== 'string') throw Error('Expected project MJCF file');
  const xml = new DOMParser().parseFromString(source, 'application/xml');
  if (xml.doctype || xml.querySelector('parsererror')) throw Error('Invalid MJCF XML');
  const root = xml.documentElement;
  if (!['mujoco','worldbody','body','geom'].includes(root.tagName)) throw Error('Expected mujoco, worldbody, body or geom');
  const assets = new Map(), names = new Set();
  const prefix = path.slice(0, path.lastIndexOf('/') + 1);
  for (const node of xml.querySelectorAll('*')) {
    if (!elements.has(node.tagName) || node.namespaceURI || node.hasAttribute('plugin')) throw Error('Unsupported MJCF element ' + node.tagName);
    if (node.hasAttribute('mocap')) throw Error('Mocap bodies are unsupported');
    if (node.tagName === 'geom' && !['', 'plane', 'sphere', 'capsule', 'ellipsoid', 'cylinder', 'box', 'mesh'].includes(node.getAttribute('type') || '')) throw Error('Unsupported geom type');
    if (node.hasAttribute('name')) names.add(node.getAttribute('name'));
    if (node.hasAttribute('file')) {
      const file = normalizePath(node.getAttribute('file'));
      if (!/\.(obj|stl|png)$/i.test(file)) throw Error('Expected OBJ, STL or PNG');
      const data = project.files.get(prefix + file);
      if (data == null) throw Error('Missing asset ' + prefix + file);
      assets.set(file, typeof data === 'string' ? new TextEncoder().encode(data) : data);
    }
    if (node.tagName === 'geom') {
      if (!node.hasAttribute('mass') && !node.hasAttribute('density')) node.setAttribute('density', '1000');
      if (!node.hasAttribute('contype') && !node.hasAttribute('conaffinity')) {
        node.setAttribute('contype', '128'); node.setAttribute('conaffinity', '511');
      }
    }
  }
  const serialize = node => new XMLSerializer().serializeToString(node);
  const contents = node => node ? [...node.children].map(serialize).join('') : '';
  const world = root.tagName === 'mujoco' ? root.querySelector(':scope > worldbody') : root;
  if (!world) throw Error('Expected worldbody');
  const parts = world.tagName === 'worldbody' ? [...world.children] : [world];
  const bodies = parts.map(node => node.tagName === 'body' ? serialize(node) : '<body>' + serialize(node) + '</body>').join('');
  let template = await templates['../notebook/templates/' + model + '.xml']();
  template = template.replace('</asset>', () => contents(root.querySelector(':scope > asset')) + '</asset>')
    .replace('</worldbody>', () => bodies + '</worldbody>');
  for (const section of root.querySelectorAll(':scope > equality,:scope > contact')) {
    for (const child of section.children) for (const attr of child.attributes) {
      if (/^(body|joint|geom|site)[12]$/.test(attr.name) && !names.has(attr.value)) throw Error('Only project constraints are editable');
    }
    template = template.replace('</mujoco>', () => serialize(section) + '</mujoco>');
  }
  return { xml: template, assets };
}
export async function scene(ctx, input, signal) {
  const { action, path = 'scene.xml' } = input;
  if (action === 'revert') {
    const result = await ctx.lab({ action });
    ctx.project.write(sceneManifest, undefined, 'agent');
    return { restored: true, bodies: result.bodies.length };
  }
  const type = templateFor(ctx.entry);
  const manifest = JSON.stringify({ path, type });
  if (action === 'apply') ctx.project.validate(new Map([[sceneManifest, manifest]]));
  const config = await prepareScene(ctx.project, path, type);
  signal.throwIfAborted();
  const value = await ctx.lab({ action, ...config });
  const result = value.result || value;
  const summary = { action, path, bodies: result.bodies.map(({ id, name }) => [id, name]), contacts: result.contacts.slice(0, 10) };
  if (action === 'apply') {
    ctx.project.write(sceneManifest, manifest, 'agent');
    return summary;
  }
  const temp = renderEnvironment(ctx.getVisual().scene, value.render);
  temp.update(result.bodies.flatMap(body => [...body.position, ...body.quaternion]));
  try {
    const { image } = await observe(ctx, input, signal);
    return { ...summary, image };
  } finally { temp.dispose(); }
}
