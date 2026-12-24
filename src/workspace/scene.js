import { assemble } from './instances.js';
import { layout } from './layout.js';
import { isGeometry, precompileCAD } from './geometry.js';
import { exportOBJ } from './export-obj.js';
import { fragments, meshAssets, modelFolder, modelInputs } from './assets.js';
import { normalizePath } from './store.js';
import { renderEnvironment } from '../notebook/environment-view.js';
import { visualLayer } from './visual.js';
import { observe } from './observation.js';

export const sceneManifest = 'playground.json';
const elements = new Set([
  'mujoco',
  'asset',
  'texture',
  'mesh',
  'material',
  'worldbody',
  'body',
  'geom',
  'joint',
  'freejoint',
  'inertial',
  'site',
  'light',
  'camera',
  'equality',
  'weld',
  'connect',
  'distance',
  'contact',
  'exclude',
  'pair',
]);
export async function prepareScene(project, path, model, physics) {
  const source = project.files.get(normalizePath(path));
  if (typeof source !== 'string') throw Error('Expected project MJCF file');
  const xml = new DOMParser().parseFromString(source, 'application/xml');
  if (xml.doctype || xml.querySelector('parsererror')) throw Error('Invalid MJCF XML');
  const root = xml.documentElement;
  if (!['mujoco', 'worldbody', 'body', 'geom'].includes(root.tagName))
    throw Error('Expected mujoco, worldbody, body or geom');
  for (const include of root.querySelectorAll('include')) {
    const file = include.getAttribute('file');
    const text = fragments.get(file);
    if (!text) throw Error('Unknown /assets fragment ' + file);
    const body = new DOMParser().parseFromString(text, 'application/xml').documentElement;
    if (include.hasAttribute('pos')) body.setAttribute('pos', include.getAttribute('pos'));
    if (include.hasAttribute('name')) body.setAttribute('name', include.getAttribute('name'));
    include.replaceWith(body);
  }
  const assets = new Map(),
    references = new Map();
  const prefix = path.slice(0, path.lastIndexOf('/') + 1);
  for (const node of xml.querySelectorAll('*')) {
    if (!elements.has(node.tagName) || node.namespaceURI || node.hasAttribute('plugin'))
      throw Error('Unsupported MJCF element ' + node.tagName);
    if (node.hasAttribute('mocap')) throw Error('Mocap bodies are unsupported');
    if (
      node.tagName === 'geom' &&
      !['', 'plane', 'sphere', 'capsule', 'ellipsoid', 'cylinder', 'box', 'mesh'].includes(
        node.getAttribute('type') || '',
      )
    )
      throw Error('Unsupported geom type');
    if (node.hasAttribute('file')) {
      const file = normalizePath(node.getAttribute('file'));
      if (!isGeometry(file) && !/\.png$/i.test(file)) throw Error('Unsupported asset ' + file);
      references.set(node, file);
    }
    if (node.tagName === 'geom') {
      if (!node.hasAttribute('mass') && !node.hasAttribute('density')) node.setAttribute('density', '1000');
      if (!node.hasAttribute('contype') && !node.hasAttribute('conaffinity')) {
        node.setAttribute('contype', '128');
        node.setAttribute('conaffinity', '511');
      }
    }
  }
  const resolved = await meshAssets(project, prefix, new Set(references.values()), assets);
  for (const [node, file] of references) {
    const asset = resolved.get(file);
    if (asset !== file && !node.hasAttribute('name'))
      node.setAttribute(
        'name',
        file
          .split('/')
          .pop()
          .replace(/\.[^.]+$/, ''),
      );
    node.setAttribute('file', asset);
  }
  const world = root.tagName === 'mujoco' ? root.querySelector(':scope > worldbody') : root;
  if (!world) throw Error('Expected worldbody');
  const parts = world.tagName === 'worldbody' ? [...world.children] : [world];
  const robots = layout(JSON.parse(project.files.get(sceneManifest)));
  const base = physics ?? (await modelInputs(project, model));
  const alternateKey = model.endsWith('/hand') ? model.slice(0, -5) : model + '/hand';
  const alternateTool = model.endsWith('/hand') ? 'gripper' : 'hand';
  const variant =
    robots.some((r) => r.model === 'semi_lv1' && r.effector === alternateTool) &&
    project.files.has(modelFolder(alternateKey) + 'world.xml')
      ? await modelInputs(project, alternateKey)
      : null;
  if (variant)
    for (const [name, value] of variant.assets) if (!base.assets.has(name)) base.assets.set(name, value);
  const template = await assemble(base.xml, robots, {
    alternate: variant?.xml,
    alternateTool,
    assets: [...(root.querySelector(':scope > asset')?.children ?? [])],
    bodies: parts,
    constraints: root.querySelectorAll(':scope > equality,:scope > contact'),
  });
  for (const [file, bytes] of base.assets) {
    if (assets.has(file)) throw Error('Reserved mesh filename: ' + file);
    assets.set(file, bytes);
  }
  return { xml: template, assets, robots };
}
export async function scene(ctx, input, signal) {
  const settings = JSON.parse(ctx.project.files.get(sceneManifest));
  const { action, path = settings.objects } = input;
  if (action === 'precompile') return precompileCAD(ctx.project, input.source, 'agent', signal);
  if (action === 'export_obj') return exportOBJ(ctx, input, 'agent', signal);
  if (path === sceneManifest) throw Error('Use reload to read playground.json');
  if (action === 'revert') {
    if (path.endsWith('.json')) {
      const saved = JSON.parse(ctx.project.files.get(sceneManifest) ?? '{}');
      delete saved.visual;
      ctx.project.write(sceneManifest, JSON.stringify(saved, null, 2), 'agent');
      ctx.setLayer(null);
      return { restored: true };
    }
    const empty = '<mujoco><worldbody/></mujoco>';
    const files = new Map(ctx.project.files);
    files.set(settings.objects, empty);
    const config = await prepareScene({ files }, settings.objects, ctx.entry.preview);
    const result = await ctx.lab({ action: 'apply', ...config });
    signal.throwIfAborted();
    ctx.setLayer(null);
    delete settings.visual;
    ctx.project.write(sceneManifest, JSON.stringify(settings, null, 2), 'agent');
    ctx.project.write(settings.objects, empty, 'agent');
    return { restored: true, bodies: result.bodies.length };
  }
  if (path.endsWith('.json')) {
    const { bodies } = await ctx.lab({ action: 'inspect' });
    const layer = await visualLayer(ctx.project, path, bodies);
    const previous = ctx.getLayer(),
      model = ctx.getVisual();
    let preview = false;
    try {
      signal.throwIfAborted();
      if (ctx.status().backend !== 'sim') throw Error('Requires SIM');
      const summary = { action, path, nodes: layer.count, views: [...layer.cameras.keys()] };
      if (action === 'apply') {
        const saved = JSON.parse(ctx.project.files.get(sceneManifest) ?? '{}');
        ctx.project.write(sceneManifest, JSON.stringify({ ...saved, visual: path }), 'agent');
        ctx.setLayer(layer);
        return summary;
      }
      const camera = input.view ? layer.cameras.get(input.view) : layer.cameras.values().next().value;
      if (input.view && !camera) throw Error('Unknown project view');
      preview = true;
      previous?.show(model, false);
      layer.show(model, true);
      ctx.stage.scene.add(layer.root);
      const { image } = await observe(ctx, { ...camera, ...input, view: undefined }, signal);
      return { ...summary, image };
    } finally {
      if (preview) {
        layer.show(model, false);
        previous?.show(model, true);
      }
      if (ctx.getLayer() !== layer) layer.dispose();
      ctx.stage.invalidate();
    }
  }
  const type = ctx.entry.preview;
  const manifest = JSON.stringify({ ...settings, objects: path, visual: undefined }, null, 2);
  if (action === 'apply') ctx.project.validate(new Map([[sceneManifest, manifest]]));
  const config = await prepareScene(ctx.project, path, type);
  signal.throwIfAborted();
  const value = await ctx.lab({ action, ...config });
  signal.throwIfAborted();
  const result = value.result || value;
  const summary = {
    action,
    path,
    bodies: result.bodies.map(({ id, name }) => [id, name]),
    contacts: result.contacts.slice(0, 10),
  };
  if (action === 'apply') {
    ctx.setLayer(null);
    ctx.project.write(sceneManifest, manifest, 'agent');
    return summary;
  }
  const temp = renderEnvironment(ctx.getVisual(), value.render);
  temp.update(result.bodies.flatMap((body) => [...body.position, ...body.quaternion]));
  try {
    const { image } = await observe(ctx, input, signal);
    return { ...summary, image };
  } finally {
    temp.dispose();
  }
}
