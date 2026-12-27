import { motionClock } from '../../../sim2real/clock.js';
import { loadIdle, idlePreview } from '../../../simulation/idle.js';
import { disableHandContacts } from '../../../simulation/engine.js';
import { msg } from '../../../locales/index.js';
import { createMotionBackend } from '../../../simulation/physics.js';
import { advancePoseTransition, createPoseTransition } from '../../../simulation/pose-transition.js';
import { createStudioBias } from '../../../simulation/studio-bias.js';
import { studioRobot } from './hand-kinematics.js';

let idle, idleStart, backend, robot, measurePose, token, playback, transition, validation, compiler;
let motionSequence, bias;
const runClock = motionClock(tick);
const send = (type, value = {}, transfer = []) => self.postMessage({ type, id: token, ...value }, transfer);
const runtime = () => backend.runtime;

function advance(index) {
  const { target } = runtime();
  if (transition) {
    if (advancePoseTransition(transition, 0.01, target)) transition = null;
    return;
  }
  const { positions, last, loop, continuous } = playback;
  playback.index = index ?? playback.index + 1;
  if (playback.index >= last) {
    if (!loop) {
      playback.index = last;
      playback.playing = false;
      playback.finished = true;
    } else {
      playback.index = 0;
      if (!continuous) return transitionTo(positions.subarray(0, target.length));
    }
  }
  const offset = playback.index * target.length;
  target.set(positions.subarray(offset, offset + target.length));
}

function applyTarget() {
  const { meta, data, target } = runtime();
  const qpos = data.qpos;
  for (let i = 0; i < target.length; i++) qpos[meta.controlled_q[i]] = target[i];
}

function sendMotion(done, stationary = done) {
  const positions = runtime().target;
  const torque = bias.compute(positions, stationary);
  send('motion', { sequence: motionSequence, positions, torque, done });
}

function tick() {
  if (transition || (playback?.playing && !playback.audioClock)) advance();
  applyTarget();
  runtime().data.time += 0.01;
  const stopped = !transition && !playback?.playing;
  if (motionSequence) {
    sendMotion(stopped);
    if (stopped) motionSequence = null;
  }
  if (stopped) frame();
  return !!transition || (!stopped && !playback.audioClock);
}

function snapshot() {
  if (idle) {
    const now = performance.now();
    idleStart ??= now;
    idle((now - idleStart) / 1000, runtime().target);
    applyTarget();
  }
  backend.snapshot(token, { idle: !!idle, animating: !!(idle || transition || playback?.playing) });
}

function frame(sequence = playback?.sequence) {
  snapshot();
  send('playback', {
    track: playback?.track,
    time: playback ? playback.index / 100 : 0,
    playing: !!playback?.playing,
    advancing: !!playback?.playing && !transition,
    audioClock: playback?.audioClock,
    loop: playback?.loop,
    finished: playback?.finished,
    sequence,
  });
  if (playback) playback.finished = false;
}

function sample(positions, time, target) {
  const width = target.length,
    last = positions.length / width - 1;
  const frame = Math.min(time * 100, last),
    a = Math.floor(frame),
    b = Math.min(a + 1, last),
    u = frame - a;
  for (let j = 0; j < width; j++)
    target[j] = positions[a * width + j] * (1 - u) + positions[b * width + j] * u;
}

function transitionTo(to) {
  const { meta, data, target } = runtime();
  const from = Array.from(meta.controlled_q, (q) => data.qpos[q]);
  transition = createPoseTransition(from, to, robot.joint_names);
  if (!transition) target.set(to);
}

function closingSpeed(collision, contact, velocity) {
  const row = collision.jacobian(contact);
  let speed = 0;
  for (let j = 0; j < row.length; j++) speed -= row[j] * velocity[j];
  return Math.max(0, speed);
}

const maxOverlap = 0.001,
  maxClosingSpeed = 0.25;
function contacts(collision, velocity, time, errors, stage) {
  const { data, model, meta } = collision;
  data.qvel.set(velocity);
  collision.detect();
  if (!data.ncon) return;
  const collection = data.contact;
  try {
    for (let i = 0; i < data.ncon; i++) {
      const c = collection.get(i);
      try {
        if (c.geom1 < 0 || c.geom2 < 0 || c.dist >= 0 || !(meta.robot[c.geom1] || meta.robot[c.geom2]))
          continue;
        const body = (geom) => backend.mj.mj_id2name(model, 1, model.geom_bodyid[geom]);
        const first = body(c.geom1),
          second = body(c.geom2);
        if (
          errors.some(
            (e) => e.code === 'collision' && e.first === first && e.second === second && e.stage === stage,
          )
        )
          continue;
        const speed = closingSpeed(collision, c, velocity);
        if (c.dist >= -maxOverlap && speed <= maxClosingSpeed) continue;
        errors.push({
          code: 'collision',
          stage,
          message: msg.studio.clearance,
          first,
          second,
          time,
          distance: c.dist,
          limit: -maxOverlap,
          unit: 'm',
          closing_speed: speed,
          speed_limit: maxClosingSpeed,
          speed_unit: 'm/s',
        });
      } finally {
        c.delete();
      }
    }
  } finally {
    collection.delete();
  }
}

async function validate(result, port) {
  const { positions, report } = result;
  const r = (validation ??= backend.createValidationState());
  const { data, meta } = r;
  const width = meta.controlled_q.length;
  if (
    positions.length < 2 * width ||
    positions.length > 12001 * width ||
    positions.length % width ||
    !positions.every(Number.isFinite)
  )
    throw new Error(msg.studio.trajectory);
  const query = r.collision.data,
    queryModel = r.collision.model;
  const q = r.target,
    start = performance.now();
  let maxError = 0,
    maxAt = 0,
    maxJoint = 0,
    lastYield = start,
    lastProgress = start;
  backend.reset(r);
  const duration = (positions.length / width - 1) / 100;
  const from = q.slice(),
    previous = q.slice();
  const referenceVelocity = new Float64Array(queryModel.nv);
  const aligned = from.every((v, j) => v === positions[j]);
  const lead = aligned ? 0 : 1.5;
  const steps = Math.ceil((duration + lead + 0.5) / meta.dt);
  for (let i = 0; i <= steps; i++) {
    const t = i * meta.dt - lead;
    if (t < 0) {
      const x = Math.min(1, (t + 1.5) / 1.5),
        u = x * x * x * (10 + x * (-15 + 6 * x));
      for (let j = 0; j < width; j++) q[j] = from[j] + u * (positions[j] - from[j]);
    } else sample(positions, Math.min(t, duration), q);
    const reference = query.qpos;
    reference.set(data.qpos);
    for (let j = 0; j < width; j++) {
      reference[meta.controlled_q[j]] = q[j];
      referenceVelocity[meta.driven_v[j]] = (q[j] - previous[j]) / meta.dt;
    }
    previous.set(q);
    contacts(r.collision, referenceVelocity, Math.max(0, t), report.errors, 'reference');
    backend.step(r);
    const actual = data.qpos;
    if (!actual.every(Number.isFinite) || !data.qvel.every(Number.isFinite))
      throw new Error(msg.studio.simulation);
    for (let j = 0; j < width; j++) {
      const error = Math.abs(actual[meta.controlled_q[j]] - q[j]);
      if (error > maxError) {
        maxError = error;
        maxAt = Math.max(0, t);
        maxJoint = j;
      }
    }
    query.qpos.set(actual);
    contacts(r.collision, data.qvel, Math.max(0, t), report.errors, 'simulation');
    const now = performance.now();
    if (now - lastYield > (playback?.playing || transition ? 2 : 6)) {
      backend.restoreMotionTargets();
      if (now - lastProgress >= 100) {
        lastProgress = now;
        send('validation-progress', { time: Math.max(0, t), duration });
      }
      await (globalThis.scheduler?.yield?.() ?? new Promise((resolve) => setTimeout(resolve, 0)));
      if (port !== compiler) return;
      lastYield = performance.now();
    }
  }
  if (maxError > 0.08)
    report.warnings.push({
      code: 'tracking',
      message: msg.studio.tracking,
      joint: meta.robot.joint_names[maxJoint],
      time: maxAt,
      value: maxError,
      limit: 0.08,
      unit: 'rad',
    });
  report.checks.reference_collision = report.errors.some((e) => e.stage === 'reference')
    ? 'failed'
    : 'passed';
  report.checks.simulation_collision = report.errors.some((e) => e.stage === 'simulation')
    ? 'failed'
    : 'passed';
  report.checks.tracking = maxError > 0.08 ? 'warning' : 'passed';
  report.metrics.max_tracking_error = maxError;
  report.metrics.simulation_seconds = (performance.now() - start) / 1000;
  report.passed = report.errors.length === 0;
  return result;
}

function configureValidation(mj, collision) {
  const { model } = collision;
  disableHandContacts(mj, model);
  const parts = Array.from(model.geom_bodyid, (id) => mj.mj_id2name(model, mj.mjtObj.mjOBJ_BODY.value, id));
  const torso = parts.map((name) => name === 'waist_pitch_link');
  const shoulder = parts.map(
    (name) => name === 'left_shoulder_roll_link' || name === 'right_shoulder_roll_link',
  );
  collision.pairClearance = (a, b) =>
    (torso[a] && shoulder[b]) || (torso[b] && shoulder[a]) ? 0.008 : undefined;
}

async function request(message) {
  if (message.type === 'load') {
    token = message.id;
    send('progress', { step: 'worker', status: 'done' });
    const [loaded, motion] = await Promise.all([createMotionBackend(message.scene, token), loadIdle()]);
    backend = loaded;
    bias?.dispose();
    bias = createStudioBias(backend.mj, runtime().meta.robot.joint_names);
    disableHandContacts(backend.mj, runtime().model);
    configureValidation(backend.mj, runtime().collision);
    ({ robot, measurePose } = studioRobot(backend.mj, runtime()));
    idle = idlePreview(motion, robot.joint_names);
    frame();
    send('model-ready', { robot, simulation: runtime().meta.simulation });
    return;
  }
  if (message.id !== token) return;
  if (message.type === 'next-frame') {
    if (idle) snapshot();
    else if (transition || playback?.playing) {
      if (playback?.audioClock && !transition && message.sequence === playback.sequence) {
        const index = Math.round(message.time * 100);
        runtime().data.time += (index - playback.index) / 100;
        advance(index);
        applyTarget();
        if (transition) runClock(true);
      }
      frame();
    }
    return;
  }
  if (message.type === 'compiler') {
    compiler?.close();
    const port = (compiler = message.port);
    port.onmessage = async ({ data }) => {
      try {
        const result = await validate(data, port);
        if (port === compiler) port.postMessage(result, [result.positions.buffer]);
      } catch (error) {
        port.postMessage({ error: error.message });
      } finally {
        backend.restoreMotionTargets();
      }
    };
    return;
  }
  if (message.type === 'loop') {
    if (playback?.track === message.track) playback.loop = message.loop;
    return;
  }
  if (message.type === 'pause') {
    motionSequence = null;
    transition = null;
    if (playback) {
      playback.playing = false;
      playback.sequence = message.sequence;
    }
    runClock(false);
    frame(message.sequence);
    return;
  }
  if (['play', 'seek', 'reset'].includes(message.type)) {
    idle = null;
    motionSequence = message.real ? message.sequence : null;
    if (message.pose) {
      bias.configure(message.dynamics);
      runtime().target.set(message.pose);
      applyTarget();
      sendMotion(false, true);
    }
  }
  if (message.type === 'play' || message.type === 'seek') {
    const positions = message.positions || (playback?.track === message.track && playback?.positions);
    if (!positions) throw Error(msg.robot.invalidTarget);
    const width = runtime().target.length,
      last = positions.length / width - 1;
    const index = Math.max(0, Math.min(last, Math.round(message.time * 100)));
    playback = {
      positions,
      track: message.track,
      loop: message.loop,
      continuous: message.continuous ?? message.loop,
      audioClock: message.audioClock && !message.real,
      sequence: message.sequence,
      playing: message.type === 'play',
      index,
      last,
    };
    transitionTo(positions.subarray(index * width, (index + 1) * width));
    runClock(motionSequence || transition || playback?.playing);
    frame();
    return;
  }
  if (message.type === 'reset') {
    if (!backend) return;
    transition = playback = null;
    if (message.real) transitionTo(robot.home);
    else backend.reset();
    frame(message.sequence);
    runClock(motionSequence || transition || playback?.playing);
    return;
  }
  if (message.type !== 'call') return;
  if (message.method === 'measure_pose') {
    try {
      const poses = message.value;
      if (!Array.isArray(poses) || poses.length < 1 || poses.length > 8)
        throw new Error(msg.studio.poseCount);
      send('result', { request: message.request, value: poses.map(measurePose) });
    } catch (error) {
      send('result', { request: message.request, error: error.message });
    }
    return;
  }
}

self.onmessage = ({ data }) => {
  request(data).catch((error) => send('error', { message: error.stack || error.message }));
};
