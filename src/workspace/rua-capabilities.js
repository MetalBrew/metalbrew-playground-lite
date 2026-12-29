import { availableIK, defaultIK } from './ik.js';
import { cameraLayout } from './cameras.js';

const defaults = {
  ik: defaultIK,
  recording: true,
  cad: true,
  gripDetection: true,
  autoObserve: true,
  team: true,
};

export function ruaCapabilities(config, id) {
  return { ...defaults, ...config?.ruaCapabilities?.[id] };
}

export function turnCapabilities(config, id, nodes) {
  const options = structuredClone(ruaCapabilities(config, id));
  options.external =
    nodes
      ?.access(id)
      .filter((c) => c.enabled)
      .map((c) => c.id) ?? [];
  if (options.cad && config?.models)
    options.descriptions = Object.fromEntries(
      Object.entries(config.models)
        .filter(([key]) => modelEnabled(options, key))
        .map(([key, model]) => [key, model.description ?? '']),
    );
  return options;
}

export function validateCapabilities({ ruaCapabilities }) {
  if (ruaCapabilities === undefined) return;
  function entries(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw Error('Expected ruaCapabilities map');
    return Object.entries(value);
  }
  function flag(name, value, keys) {
    if (typeof value !== 'boolean' || (keys && !keys.includes(name)))
      throw Error('Invalid RUA capability: ' + name);
  }
  for (const [, options] of entries(ruaCapabilities)) {
    for (const [name, value] of entries(options)) {
      if (name === 'ik') {
        if (value !== 'off' && !availableIK(value)) throw Error('Unavailable IK solver: ' + value);
      } else if (name === 'cameras') {
        for (const [cam, settings] of entries(value)) {
          if (!['head', 'left', 'right'].includes(cam)) throw Error('Invalid onboard camera: ' + cam);
          for (const [key, on] of entries(settings)) flag(key, on, ['enabled', 'depth']);
        }
      } else if (name === 'recordCameras') {
        for (const [cam, on] of entries(value)) {
          if (!/^(head|left|right|external\/[A-Za-z][\w-]*)$/.test(cam))
            throw Error('Invalid recording camera: ' + cam);
          flag(cam, on);
        }
      } else if (name === 'models') {
        for (const [id, enabled] of entries(value)) flag(id, enabled);
      } else flag(name, value, Object.keys(defaults));
    }
  }
}

export function recordingSelected(options, camera, backend) {
  return options.recordCameras?.[camera] ?? (backend === 'real' || !camera.startsWith('external/'));
}

export function cameraEnabled(options, cam) {
  return options?.cameras?.[cam]?.enabled !== false;
}

export function modelEnabled(options, id) {
  return options?.cad !== false && (id == null || options?.models?.[id] !== false);
}

// Only built-in examples have a stable identity across page reloads. Imported
// workspaces keep their own manifest and must never inherit the slot's settings.
const storageKey = (id) => 'metalbrew-rua:' + id;

// Save only edited fields so that later example releases can change other defaults.
function mapFlags(current, previous, merge = false) {
  const result = merge ? { ...previous } : {};
  for (const [key, value] of Object.entries(current ?? {})) {
    const prior = previous?.[key];
    if (typeof value === 'boolean' || typeof value === 'string') {
      if (merge || value !== prior) result[key] = value;
    } else {
      const nested = mapFlags(value, prior, merge);
      if (Object.keys(nested).length) result[key] = nested;
    }
  }
  return result;
}

export function rememberCapabilities(project, config) {
  if (project.state.imported) return;
  const original = JSON.parse(project.base.get('playground.json'));
  const ruaCapabilities = mapFlags(config.ruaCapabilities, original.ruaCapabilities);
  const descriptions = Object.fromEntries(
    Object.entries(config.models ?? {})
      .filter(
        ([id, spec]) =>
          Object.hasOwn(original.models ?? {}, id) && spec.description !== original.models[id].description,
      )
      .map(([id, spec]) => [id, spec.description]),
  );
  const external = {};
  const base = cameraLayout(original);
  for (const camera of cameraLayout(config)) {
    const prior = base.find((c) => c.id === camera.id);
    if (!prior) continue;
    for (const id of new Set([...prior.robots, ...camera.robots])) {
      const enabled = camera.robots.includes(id);
      if (enabled !== prior.robots.includes(id)) (external[camera.id] ??= {})[id] = enabled;
    }
  }
  const saved = { ruaCapabilities, descriptions, external };
  if (Object.values(saved).some((map) => Object.keys(map).length))
    localStorage.setItem(storageKey(project.id), JSON.stringify(saved));
  else clearCapabilities(project);
}

export function restoreCapabilities(project) {
  if (project.state.imported) return;
  try {
    const data = localStorage.getItem(storageKey(project.id));
    if (!data) return;
    const saved = JSON.parse(data);
    validateCapabilities(saved);
    const config = JSON.parse(project.files.get('playground.json'));
    if (Object.keys(saved.ruaCapabilities).length)
      config.ruaCapabilities = mapFlags(saved.ruaCapabilities, config.ruaCapabilities, true);
    for (const [id, text] of Object.entries(saved.descriptions ?? {})) {
      if (typeof text === 'string' && Object.hasOwn(config.models ?? {}, id))
        config.models[id].description = text;
    }
    if (Object.keys(saved.external).length) {
      config.cameras = cameraLayout(config);
      for (const camera of config.cameras) {
        const robots = new Set(camera.robots);
        for (const [id, on] of Object.entries(saved.external[camera.id] ?? {})) {
          if (on === true) robots.add(id);
          if (on === false) robots.delete(id);
        }
        camera.robots = [...robots];
      }
    }
    project.write('playground.json', JSON.stringify(config, null, 2), 'user');
  } catch {
    // Storage may be unavailable or contain outdated settings.
  }
}

export function clearCapabilities(project) {
  if (!project.state.imported) localStorage.removeItem(storageKey(project.id));
}
