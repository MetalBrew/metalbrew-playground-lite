import { motionMixer } from './motion.js';

const json = (data) => JSON.stringify(data, null, 2);
// Mirror the lateral axes only. The two arm clips remain independently editable in each project.
function explain(side, sign) {
  return {
    description: 'Explain with the ' + side + ' forearm, palm up, two gentle beats',
    loop: true,
    seconds: 3.8,
    tracks: {
      [side + '_shoulder_pitch_joint']: [0, -0.42, -0.62, -0.48, -0.66, -0.43, 0],
      [side + '_shoulder_roll_joint']: [0, 0.19, 0.32, 0.27, 0.42, 0.25, 0].map((v) => v * sign),
      [side + '_elbow_joint']: [0, -0.56, -0.72, -0.52, -0.64, -0.49, 0],
      [side + '_wrist_roll_joint']: [0, -0.68, -1.04, -0.92, -1.13, -0.78, 0].map((v) => v * sign),
    },
  };
}
const presets = {
  breathe: {
    description: 'Automatic resting breath',
    seconds: 4.6,
    tracks: {
      waist_pitch_joint: [0, 0.021, 0],
      right_shoulder_roll_joint: [0, -0.035, 0],
      left_shoulder_roll_joint: [0, 0.035, 0],
    },
  },
  nod: {
    description: 'Double nod, affirmative',
    seconds: 1.4,
    tracks: { head_pitch_joint: [0, 0.25, -0.045, 0.18, 0] },
  },
  shake: {
    description: 'Gentle head shake, negative',
    seconds: 1.6,
    tracks: { head_yaw_joint: [0, 0.33, -0.33, 0.22, -0.16, 0] },
  },
  listen: {
    description: 'Lean to one side, curious and attentive',
    seconds: 2.1,
    tracks: { head_yaw_joint: [0, 0.14, 0.14, 0], waist_roll_joint: [0, 0.08, 0.08, 0] },
  },
  wave: {
    description: 'High right-hand wave, energetic greeting or farewell',
    seconds: 2.9,
    tracks: {
      right_shoulder_pitch_joint: [0, -1.55, -1.6, -1.55, 0],
      right_shoulder_roll_joint: [0, -0.53, -0.48, -0.53, 0],
      right_elbow_joint: [0, -0.85, -0.85, -0.85, 0],
      right_wrist_yaw_joint: [0, 0, -0.45, 0.44, -0.45, 0.44, -0.45, 0, 0],
    },
  },
  bow: {
    description: 'Formal bow, gratitude or apology',
    seconds: 2.1,
    tracks: { waist_pitch_joint: [0, 0.19, 0.19, 0], head_pitch_joint: [0, 0.23, 0.23, 0] },
  },
  talk: {
    description: 'Relaxed speech, small alternating head and shoulder accents',
    speaking: true,
    loop: true,
    seconds: 3.2,
    tracks: {
      head_pitch_joint: [0, 0.105, -0.025, 0.065, 0, 0.08, -0.02, 0],
      head_yaw_joint: [0, -0.09, -0.045, 0.06, 0.105, 0.055, 0],
      waist_yaw_joint: [0, 0.055, 0.03, -0.058, -0.035, 0],
      right_shoulder_pitch_joint: [0, -0.15, -0.09, -0.04, 0],
      left_shoulder_pitch_joint: [0, -0.04, -0.09, -0.15, 0],
      right_elbow_joint: [0, -0.22, -0.13, -0.05, 0],
      left_elbow_joint: [0, -0.05, -0.12, -0.22, 0],
    },
  },
  explain_left: explain('left', 1),
  explain_right: explain('right', -1),
  unfold: {
    description: 'Spread both arms, expansive and welcoming',
    seconds: 2.8,
    tracks: {
      left_shoulder_pitch_joint: [0, -0.5, -0.58, -0.45, 0],
      right_shoulder_pitch_joint: [0, -0.5, -0.58, -0.45, 0],
      left_shoulder_roll_joint: [0, 0.28, 0.72, 0.65, 0],
      right_shoulder_roll_joint: [0, -0.28, -0.72, -0.65, 0],
      left_elbow_joint: [0, -0.65, -0.45, -0.4, 0],
      right_elbow_joint: [0, -0.65, -0.45, -0.4, 0],
    },
  },
  emphasize: {
    description: 'One short, confident right-hand beat',
    seconds: 1.55,
    tracks: {
      right_shoulder_pitch_joint: [0, -0.34, -0.58, -0.48, 0],
      right_shoulder_roll_joint: [0, -0.19, -0.25, -0.17, 0],
      right_elbow_joint: [0, -0.89, -0.48, -0.54, 0],
    },
  },
  invite: {
    description: 'Soft invitation with the left hand, offering the floor',
    seconds: 2.5,
    tracks: {
      left_shoulder_pitch_joint: [0, -0.58, -0.91, -0.78, 0],
      left_shoulder_roll_joint: [0, 0.21, 0.32, 0.34, 0],
      left_wrist_roll_joint: [0, -0.68, -1.25, -1.08, 0],
      left_elbow_joint: [0, -0.72, -0.36, -0.31, 0],
    },
  },
  ponder: {
    description: 'Thoughtful upward glance, weighing a question',
    seconds: 1.9,
    tracks: {
      head_pitch_joint: [0, -0.16, -0.13, 0],
      head_yaw_joint: [0, -0.28, -0.22, 0],
    },
  },
};
export function seed(id, name, persona) {
  if (!/^[a-z][a-z0-9_-]{0,47}$/.test(id) || !name?.trim() || !persona?.trim())
    throw Error('Expected id, name and persona');
  return new Map([
    ['roles/' + id + '/role.json', json({ name, persona, voice: 'bailin', state: {}, tools: {}, scene: [] })],
    ['roles/' + id + '/actions.json', json(presets)],
  ]);
}
export function libraryBase() {
  const examples = import.meta.glob('./examples/*/*', { eager: true, query: '?raw', import: 'default' });
  return exampleFiles(examples);
}
export function exampleFiles(examples) {
  const files = new Map();
  for (const [path, text] of Object.entries(examples)) {
    const [, , id, file] = path.split('/');
    const root = 'roles/' + id + '/';
    files.set(root + file, text);
    if (file === 'role.json' && !files.has(root + 'actions.json'))
      files.set(root + 'actions.json', json(presets));
  }
  for (const [path, source] of files)
    if (path.endsWith('actions.json')) files.set(path, json({ ...presets, ...JSON.parse(source) }));
  return files;
}

export function projects(files) {
  const list = new Map();
  for (const [path, text] of files) {
    const id = /^roles\/([a-z][a-z0-9_-]{0,47})\/role\.json$/.exec(path)?.[1];
    if (!id) continue;
    let label;
    try {
      label = JSON.parse(text).name;
    } catch {}
    list.set(id, typeof label === 'string' ? label : id);
  }
  return list;
}
export function loadProject(files, id, robot) {
  if (!projects(files).has(id)) throw Error('Unknown role · ' + id);
  const root = 'roles/' + id + '/';
  function file(path) {
    if (
      !/^[\w.-]+(?:\/[\w.-]+)*$/.test(path) ||
      path.includes('..') ||
      typeof files.get(root + path) !== 'string'
    )
      throw Error('Missing file · ' + path);
    return files.get(root + path);
  }
  const role = JSON.parse(file('role.json'));
  if (![role.name, role.persona].every((s) => typeof s === 'string' && s.trim()))
    throw Error('Missing role name / persona');
  role.actions = JSON.parse(file('actions.json'));
  role.state ??= {};
  role.tools ??= {};
  role.scene ??= [];
  for (const obj of [role.actions, role.tools, role.state])
    if (!obj || Object.getPrototypeOf(obj) !== Object.prototype) throw Error('Expected a JSON object');
  if (role.set && !['atelier', 'lobby', 'orbit'].includes(role.set)) throw Error('Unknown set');
  for (const locale of ['zh', 'en']) {
    const features = role.features?.[locale];
    if (features != null && (!Array.isArray(features) || features.some((item) => typeof item !== 'string')))
      throw Error('Expected a feature list · ' + locale);
  }
  if (role.panel) {
    file(role.panel);
    role.panel = root + role.panel;
  }
  for (const [key, spec] of Object.entries(role.tools)) {
    if (
      !/^[a-z][a-z0-9_]{0,47}$/.test(key) ||
      ['constructor', 'gesture', 'express', 'compute'].includes(key) ||
      typeof spec?.description !== 'string' ||
      !spec.description.trim()
    )
      throw Error('Invalid tool · ' + key);
    if (spec.args && Object.getPrototypeOf(spec.args) !== Object.prototype)
      throw Error('Invalid tool arguments · ' + key);
    if (spec.url) {
      const url = new URL(spec.url);
      if (url.protocol !== 'https:' || url.username || url.password || spec.script)
        throw Error('Expected HTTPS tool · ' + key);
    } else {
      spec.source = file(spec.script);
      spec.python = spec.script.endsWith('.py');
      if (!spec.python && !spec.script.endsWith('.js')) throw Error('Expected .js or .py');
    }
    for (const [name, type] of Object.entries(spec.args || {}))
      if (
        !/^[a-z][\w]*$/.test(name) ||
        !(
          ['boolean', 'string', 'number'].includes(type) ||
          (Array.isArray(type) && type.length && type.every((v) => typeof v === 'string'))
        )
      )
        throw Error('Invalid argument · ' + name);
  }
  if (!Array.isArray(role.scene) || role.scene.length > 150) throw Error('Invalid scene');
  for (const item of role.scene) {
    if (
      !['box', 'ring', 'ball', 'cylinder'].includes(item.shape) ||
      ![item.size, item.position, item.rotation ?? [0, 0, 0]].every(
        (a) => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite),
      )
    )
      throw Error('Invalid scene part · ' + item.shape);
  }
  return { id, role, mixer: motionMixer(robot, role.actions) };
}
