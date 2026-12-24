import { layout } from './layout.js';
import { locale } from '../locales/index.js';

export function modelKey(config, effector = config.effector) {
  return config.model + (effector === 'hand' ? '/hand' : '');
}
export function projectEnvironment(config) {
  return {
    workspace: true,
    mode: config.mode,
    scene: modelKey(config),
    packages: ['numpy'],
    robot: { dynamics: 'semi_lv1_lift', workcell: 'semi_lv1' }[config.mode],
    teleop: config.teleop,
    poseIK: config.teleop,
    stereo: !!config.stereo,
    engines: config.engines,
  };
}
export function configuredEntry(base, source) {
  const config = JSON.parse(source);
  if (config?.lab != null || !['workcell', 'dynamics'].includes(config?.mode))
    throw Error('Invalid simulation mode');
  if (typeof config.model !== 'string' || !/^[\w-]+(?:\/[\w-]+)*$/.test(config.model))
    throw Error('Invalid model key');
  for (const field of ['home', 'scene', 'objects']) {
    if (typeof config[field] !== 'string' || !config[field]) throw Error('Missing ' + field);
  }
  if (!config.home.includes('{lang}') || !config.home.endsWith('.html'))
    throw Error('Expected bilingual home HTML');
  if (![config.scene, config.objects].every((path) => path.endsWith('.xml')))
    throw Error('Expected scene XML');
  for (const key of ['real', 'teleop']) {
    if (typeof config[key] !== 'boolean') throw Error('Invalid ' + key);
  }
  if (config.teleop && config.mode !== 'workcell')
    throw Error(
      'playground.json · dynamics requires teleop=false. Teleoperation needs a workcell model with IK targets.',
    );
  if (config.solver && !['KeyIK', 'DAQP', 'SuperSonicLite'].includes(config.solver))
    throw Error('Invalid solver');
  if (config.effectors || config.effector) {
    if (
      !Array.isArray(config.effectors) ||
      !config.effectors.includes(config.effector) ||
      config.effectors.some((name) => !['hand', 'gripper'].includes(name) || config.mode !== 'workcell')
    )
      throw Error('Invalid end effector');
  }
  layout(config);
  return describeEntry(base, config);
}

export function describeEntry(base, config) {
  const entry = {
    ...base,
    config,
    engines: config.engines,
    preview: modelKey(config),
    teleop: config.teleop,
    sim2real: config.real,
    get title() {
      return config.title?.[locale] ?? base.title ?? base.id;
    },
    get summary() {
      return config.summary?.[locale] ?? base.summary;
    },
  };
  if (config.effectors)
    entry.endEffectors = Object.fromEntries(config.effectors.map((e) => [e, modelKey(config, e)]));
  else delete entry.endEffectors;
  return entry;
}

const runtimeKeys = [
  'scene', 'model', 'mode', 'effector', 'teleop', 'real', 'effectors', 'solver',
  'engines', 'stereo', 'demo', 'title',
];

export function sameConfig(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b))
    return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => sameConfig(a[key], b[key]));
}

export const runtimeChanged = (current, next) => runtimeKeys.some((key) => !sameConfig(current[key], next[key]));
