import { workspacePanels } from './panels.js';
import { unpack } from '../../resources/workshop/archive.mjs';
import { configuredEntry } from './config.js';
import { normalizePath, openWorkspace } from './store.js';
import { modelFolder } from './assets.js';
import { binaries, physicsInputs, checkWorkspaceModel } from './bundle.js';
import { prepareScene } from './scene.js';
import { validateScripts } from './modules.js';

async function compile(model, inspect) {
  const worker = new Worker(new URL('./archive-worker.js', import.meta.url), { type: 'module' });
  try {
    return await new Promise((resolve, reject) => {
      worker.onerror = (event) => reject(Error(event.message || 'Cannot load MuJoCo'));
      worker.onmessage = ({ data }) => (data.error ? reject(Error(data.error)) : resolve(data.bodies));
      worker.postMessage({ model, inspect });
    });
  } finally {
    worker.terminate();
  }
}

export async function readArchive(data) {
  const entries = unpack(data);
  if (!Object.hasOwn(entries, 'playground.json')) return;
  const files = new Map();
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  for (const [name, bytes] of Object.entries(entries)) {
    const path = normalizePath(name.replace(/\/$/, ''));
    if (name.endsWith('/')) {
      if (!Object.keys(entries).some((key) => key !== name && key.startsWith(name))) files.set(path, null);
      continue;
    }
    let value = bytes;
    if (!binaries(path) && !bytes.includes(0)) {
      try {
        value = utf8.decode(bytes);
      } catch {}
    }
    files.set(path, value);
  }
  const { config } = configuredEntry({}, files.get('playground.json'));
  const project = openWorkspace('', new Map());
  project.validate(files);
  workspacePanels(config, (path) => files.get(path));
  for (const lang of ['zh', 'en']) {
    const path = config.home.replace('{lang}', lang);
    if (typeof files.get(path) !== 'string' || !files.get(path).trim()) throw Error('Missing ' + path);
    if (!config.title?.[lang]?.trim() || !config.summary?.[lang]?.trim())
      throw Error('Missing title / summary · ' + lang);
  }

  await validateScripts(files);
  const physics = await physicsInputs({ files });
  checkWorkspaceModel(files, config.mode, physics, JSON.parse(files.get(modelFolder + 'camera.json')));
  const { xml, assets } = await prepareScene({ files }, config.objects, physics);
  if (config.demo) {
    const info = JSON.parse(files.get(config.demo));
    if (!(files.get(info.file) instanceof Uint8Array) || !files.get(info.file).length)
      throw Error('Missing ' + info.file);
  }
  const bodies = await compile({ xml, assets }, !!config.visual);
  if (config.visual) {
    const { visualLayer } = await import('./visual.js');
    const layer = await visualLayer({ files }, config.visual, bodies);
    layer.dispose();
  }
  return files;
}
