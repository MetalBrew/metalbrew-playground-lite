import strokes from './strokes.json';

const raised = [-0.2186, -0.5011, -0.1756, 0.2201, 0.8833, 0.4266, -0.1666];
const grip = [
  0.916, -0.148, 0.456, 0.607,
  0.329, -0.039, 0.862, 0.63,
  0.436, -0.039, 0.897, 0.595,
  0.048, -0.184, 1.248, 0.786,
  -0.16, -0.412, 1.208, 0.939,
];

function ease(t) {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

const rollWeights = [-0.025, 0.074, 0.01, 0.013, 0.036, -0.021, 0.027, 0.013, 0.036, -0.007, 0.024, 0.01];
const relaxed = [-0.4348, 0.7353, -0.0426, 0.9285, -0.5712, -0.5218, -0.4383];
const fps = 30;
const lead = 2;
const end = lead + strokes.length / fps;

const pad = [-0.2839, 0.5299, -0.0945, 0.8249, -0.4803, -0.3035, -0.5828];
const pickup = [-0.1054, 0.6406, 0.0173, 0.3086, -0.6407, -0.1803, -0.2309];
const hover = [0.2686, 0.4715, -0.0486, -0.202, -0.481, 0.1178, -0.2114];
const press = [0.1562, 0.379, -0.1245, 0.2144, -0.4176, 0.0213, -0.5012];
const sealMotion = [
  [1, relaxed], [1.9, pickup], [2.6, pad], [3.1, pad], [3.8, pickup],
  [4.7, hover], [5.4, press], [5.9, press], [6.55, hover],
  [7.5, pickup], [8.2, pad], [8.65, pad], [9.35, pickup], [10.2, relaxed],
];

const duration = end + sealMotion.at(-1)[0];

function leftArm(t) {
  if (t <= sealMotion[0][0] || t >= sealMotion.at(-1)[0]) return relaxed;
  const i = sealMotion.findIndex(([time]) => time >= t);
  const [a, from] = sealMotion[i - 1], [b, to] = sealMotion[i];
  const f = ease((t - a) / (b - a));
  return from.map((q, j) => q + f * (to[j] - q));
}

const turn = (t) => ease((t - end - 0.25) / 2) * 2 * Math.PI;

export function reset(runtime) {
  runtime.started = null;
}

function elapsed(runtime) {
  return runtime.started == null ? 0 : Math.min(duration, runtime.data.time - runtime.started);
}

export function message(runtime, { type }) {
  if (type === 'start' && (runtime.started == null || elapsed(runtime) === duration))
    runtime.started = runtime.data.time;
}

export function idleMotion({ effector }, joints, runtime) {
  if (effector !== 'hand') return;
  const frames = Math.round(duration * fps) + 1;
  const position = [], velocity = [], wuji_hand2 = [];
  for (let i = 0; i < frames; i++) {
    const t = i / fps;
    const stroke = strokes[Math.max(0, Math.min(i - lead * fps, strokes.length - 1))];
    const lift = 1 - ease(t / lead) + ease((t - end) / 1.5);
    const elapsed = t - end;
    const close = ease((elapsed - 2.6) / 0.45) - ease((elapsed - 8.2) / 0.45);
    const roll = Math.sin(turn(t) * 3);
    const arm = raised.map((q, j) => q * lift + stroke[2 + j] * 0.0001 * (1 - lift));
    const waist = stroke[1] * 0.0001 * (1 - lift);
    position.push(waist, 0, 0, ...arm, ...leftArm(elapsed), 0, 0);
    const hand = grip.map((q, j) => q + roll * (rollWeights[j] ?? 0));
    wuji_hand2.push(...grip.map((q, j) => q * close + (j % 4 === 1 ? 0 : 0.32) * (1 - close)), ...hand);
  }
  const n = position.length, width = joints.length;
  for (let i = 0; i < n; i++)
    velocity.push((position[(i + width) % n] - position[(i + n - width) % n]) * fps / 2);
  return { frames, fps, position, velocity, wuji_hand2, time: () => elapsed(runtime) };
}

export function bind(meta, indices, tools) {
  const robot = tools.find((item) => item.effector === 'hand');
  if (robot) meta.brush = { pen: robot.body('brush'), wrist: robot.body('left_wrist_pitch_link'), robot: robot.id };
}

export function status(runtime, status) {
  const { meta, data } = runtime;
  if (!meta.brush) return;
  const { robot, pen } = meta.brush;
  const state = status.robots[robot];
  const t = elapsed(runtime);
  const index = Math.round((t - lead) * fps);
  return {
    pen,
    sealWrist: state.state === 'IDLE' && t >= end + 3 && t < end + 8.3 ? meta.brush.wrist : null,
    hairs: data.flexvert_xpos.slice(0, 90),
    writingTime: t,
    phase: runtime.started == null ? 'ready' : t === duration ? 'done' : t < end ? 'writing' : 'sealing',
    pressure: state.state === 'IDLE' ? strokes[index]?.[0] ?? 0 : 0,
    turn: turn(t),
  };
}
