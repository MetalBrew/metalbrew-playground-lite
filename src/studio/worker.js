import { Downloads, manifest } from '../runtime.js';
import { loadPython } from '../python/runtime.js';
import { createApplicationBackend } from '../physics.js';
import { PhysicsClock } from '../physics-clock.js';
import { studioRobot } from './hand-kinematics.js';
import compiler from './motion.py?raw';
import { checkSpeech, packageVersion } from './speech-data.js';

let py, backend, robot, measurePose, token, environment, compiling = false, playback, transition;
let lastFrame = 0, motionEpoch = 0, motionTimer, motionPositions, pendingReset;
const downloads = new Downloads((file) => send('download', file));
const send = (type, value = {}) => self.postMessage({ type, id: token, ...value });
const progress = (step, status) => send('progress', { step, status });
const runtime = () => backend.runtime;
const clock = new PhysicsClock({
  timestep: () => runtime().meta.dt,
  step() {
    const r = runtime(), dt = r.meta.dt;
    if (transition) {
      transition.elapsed += dt;
      const x = Math.min(1, transition.elapsed / transition.duration), u = x * x * x * (10 + x * (-15 + 6 * x));
      r.target.forEach((_, j) => { r.target[j] = transition.from[j] + u * (transition.to[j] - transition.from[j]); });
      if (x === 1) transition = null;
    } else if (playback?.playing) {
      playback.time += dt;
      const duration = motionDuration(playback.positions);
      if (playback.time >= duration) {
        if (playback.loop) playback.time %= duration;
        else { playback.time = duration; playback.playing = false; }
      }
      sample(playback.positions, playback.time, r.target);
    }
    backend.step();
  },
  afterSteps() {
    const now = performance.now(), stopped = !transition && !playback?.playing;
    if (stopped || now - lastFrame >= 33) { lastFrame = now; frame(); }
    if (stopped) clock.stop();
  },
  error: (error) => { if (playback) playback.playing = false; transition = null; frame(); send('playback-error', { message: error.message }); },
});

function sendMotion() {
  if (!motionEpoch) return;
  if (!compiling) {
    const { meta, data } = runtime();
    motionPositions = Array.from(meta.controlled_q, (address) => data.qpos[address]);
  }
  if (motionPositions) send('motion', {
    epoch: motionEpoch,
    sampledAt: performance.timeOrigin + performance.now(),
    positions: motionPositions,
    playing: !!playback?.playing,
  });
}

function frame() {
  backend.snapshot(token);
  send('playback', { track: playback?.track, time: playback?.time || 0, playing: !!playback?.playing, advancing: !!playback?.playing && !transition });
}

function motionDuration(positions) {
  return (positions.length / runtime().target.length - 1) / 100;
}

function sample(positions, time, target) {
  const width = target.length, last = positions.length / width - 1;
  const frame = Math.min(time * 100, last), a = Math.floor(frame), b = Math.min(a + 1, last), u = frame - a;
  for (let j = 0; j < width; j++) target[j] = positions[a * width + j] * (1 - u) + positions[b * width + j] * u;
}

function moveTo(to) {
  const { meta, data, target } = runtime();
  const from = Array.from(meta.controlled_q, (q) => data.qpos[q]);
  const distance = Math.max(...from.map((value, index) => Math.abs(value - to[index])));
  transition = distance > .01 ? { from, to, duration: Math.min(1.5, .15 + 1.5 * distance), elapsed: 0 } : null;
  if (!transition) target.set(to);
  clock.start();
}

async function pythonCall(name, value) {
  py.globals.set('_studio_request', JSON.stringify(value));
  let result;
  try {
    result = await py.runPythonAsync(`${name}(**json.loads(_studio_request))`);
    return result?.toJs ? result.toJs({ dict_converter: Object.fromEntries }) : result;
  } finally { result?.destroy?.(); py.globals.delete('_studio_request'); }
}

const packageDirectory = '/tmp/studio-package';

async function motionPackage(method, value) {
  const { FS } = py;
  FS.mkdir(packageDirectory);
  const archive = `${packageDirectory}/motion.zip`;
  const audioFile = (index) => `${packageDirectory}/${index}.wav`;
  try {
    if (method === 'export') {
      const records = value.map(({ audio, ...record }, index) => {
        checkSpeech(record.metadata.speech, audio, record.metadata.validation.metrics.duration);
        if (audio) FS.writeFile(audioFile(index), audio);
        return record;
      });
      await pythonCall('export_package', { records, directory: packageDirectory });
      return FS.readFile(archive);
    }
    FS.writeFile(archive, value);
    const records = await pythonCall('import_package', { directory: packageDirectory });
    const imported = [];
    for (const [index, record] of records.entries()) {
      if (record.robot !== robot.id || record.metadata.robot !== robot.id || record.metadata.modelVersion !== robot.version || record.metadata.interfaceVersion !== packageVersion || JSON.stringify(record.names) !== JSON.stringify(robot.joint_names) || record.fps !== 100) throw new Error('动作包的机器人、关节顺序或生成接口不匹配');
      const compiled = await validate(await pythonCall('compile_motion', { source: record.source, mode: record.metadata.mode ?? 'script', robot }));
      const flat = record.positions.flat();
      if (!compiled.report.passed || compiled.loop !== record.loop || flat.length !== compiled.positions.length || flat.some((q, i) => !Number.isFinite(q) || Math.abs(q - compiled.positions[i]) > 1e-9)) throw new Error(`动作 ${record.metadata.name} 的源码、NPZ 不一致或验证未通过`);
      const audio = record.metadata.speech ? FS.readFile(audioFile(index)) : null;
      checkSpeech(record.metadata.speech, audio, compiled.report.metrics.duration);
      imported.push({ metadata: record.metadata, source: record.source, ...compiled, audio });
    }
    return imported;
  } finally {
    for (const name of FS.readdir(packageDirectory).slice(2)) FS.unlink(`${packageDirectory}/${name}`);
    FS.rmdir(packageDirectory);
  }
}

function contacts(data, time, errors, stage) {
  const r = runtime(), collection = data.contact;
  try {
    for (let i = 0; i < data.ncon; i++) {
      const c = collection.get(i);
      try {
        if (c.geom1 < 0 || c.geom2 < 0 || c.dist >= .0045) continue;
        if (!(r.meta.collision_meta.robot[c.geom1] || r.meta.collision_meta.robot[c.geom2])) continue;
        const body = (geom) => backend.mj.mj_id2name(r.model, 1, r.model.geom_bodyid[geom]);
        const first = body(c.geom1), second = body(c.geom2);
        if (!errors.some((e) => e.code === 'collision' && e.first === first && e.second === second && e.stage === stage)) errors.push({ code: 'collision', stage, message: '部件间距不足 5 mm：减小幅度或调整姿态与路径', first, second, time, distance: c.dist, limit: .005, unit: 'm' });
      } finally { c.delete(); }
    }
  } finally { collection.delete(); }
}

async function validate(result) {
  result.report.checks = { numeric: result.report.passed ? 'passed' : 'failed', reference_collision: 'skipped', simulation_collision: 'skipped', tracking: 'skipped' };
  if (!result.report.passed) return result;
  const { positions, report } = result, r = runtime(), { model, data, meta } = r;
  const width = meta.controlled_q.length;
  if (positions.length < 2 * width || positions.length > 12001 * width || positions.length % width || !positions.every(Number.isFinite)) throw new Error('编译器返回无效轨迹');
  const saved = {};
  for (const key of ['qpos', 'qvel', 'qacc_warmstart', 'ctrl', 'mocap_pos', 'mocap_quat', 'eq_active']) saved[key] = data[key].slice();
  const savedTime = data.time, savedEq = model.eq_data.slice(), savedTarget = r.target.slice(), savedPosition = r.position.slice();
  const query = r.collision.data, queryModel = r.collision.model;
  const q = new Float64Array(width), start = performance.now();
  let maxError = 0, maxAt = 0, maxJoint = 0, lastYield = start;
  try {
    backend.reset();
    const duration = motionDuration(positions);
    const from = Array.from(meta.controlled_q, (j) => data.qpos[j]);
    const steps = Math.ceil((duration + 2) / meta.dt);
    for (let i = 0; i <= steps; i++) {
      const t = i * meta.dt - 1.5;
      if (t < 0) {
        const x = Math.min(1, (t + 1.5) / 1.5), u = x * x * x * (10 + x * (-15 + 6 * x));
        for (let j = 0; j < width; j++) q[j] = from[j] + u * (positions[j] - from[j]);
      } else sample(positions, Math.min(t, duration), q);
      query.qpos.set(data.qpos);
      meta.controlled_q.forEach((index, j) => { query.qpos[index] = q[j]; });
      backend.mj.mj_kinematics(queryModel, query);
      backend.mj.mj_collision(queryModel, query);
      contacts(query, Math.max(0, t), report.errors, 'reference');
      r.target.set(q); backend.step();
      if (!data.qpos.every(Number.isFinite) || !data.qvel.every(Number.isFinite)) throw new Error('仿真出现非有限状态');
      meta.controlled_q.forEach((index, j) => { const e = Math.abs(data.qpos[index] - q[j]); if (e > maxError) { maxError = e; maxAt = Math.max(0, t); maxJoint = j; } });
      query.qpos.set(data.qpos); backend.mj.mj_kinematics(queryModel, query); backend.mj.mj_collision(queryModel, query);
      contacts(query, Math.max(0, t), report.errors, 'simulation');
      if (performance.now() - lastYield > 6) {
        send('validation-progress', { time: Math.max(0, t), duration });
        await new Promise((resolve) => setTimeout(resolve, 0)); lastYield = performance.now();
      }
    }
    if (maxError > .08) report.errors.push({ code: 'tracking', message: '位置控制无法准确跟踪：降低速度或调整碰撞姿态', joint: meta.robot.joint_names[maxJoint], time: maxAt, value: maxError, limit: .08, unit: 'rad' });
    report.checks.reference_collision = report.errors.some((e) => e.stage === 'reference') ? 'failed' : 'passed';
    report.checks.simulation_collision = report.errors.some((e) => e.stage === 'simulation') ? 'failed' : 'passed';
    report.checks.tracking = maxError > .08 ? 'failed' : 'passed';
    report.metrics.max_tracking_error = maxError;
    report.metrics.simulation_seconds = (performance.now() - start) / 1000;
    report.passed = report.errors.length === 0;
    return result;
  } finally {
    for (const [key, value] of Object.entries(saved)) data[key].set(value);
    data.time = savedTime; model.eq_data.set(savedEq); r.target.set(savedTarget); r.position.set(savedPosition);
    backend.mj.mj_forward(model, data);
  }
}

async function request(message) {
  if (message.type === 'load') {
    token = message.id; environment = message.environment;
    progress('worker', 'done');
    [py, backend] = await Promise.all([loadPython(environment, downloads, progress), createApplicationBackend(environment.scene, token, { poseIK: false })]);
    ({ robot, measurePose } = studioRobot(backend.mj, runtime()));
    py.FS.mkdirTree('/home/pyodide/studio'); py.FS.writeFile('/home/pyodide/studio_motion.py', compiler);
    await py.runPythonAsync('import json\nfrom studio_motion import compile_motion, export_package, import_package, load_examples');
    if (message.interrupt) py.setInterruptBuffer(new Uint8Array(message.interrupt));
    let output = '';
    py.setStdout({ batched: (value) => { output = (output + value + '\n').slice(-16000); } });
    py.setStderr({ batched: (value) => { output = (output + value + '\n').slice(-16000); } });
    py.setStdin({ error: true });
    request.output = () => { const value = output; output = ''; return value; };
    let examples = [];
    const key = `scenes/${environment.scene}/examples.json`;
    if (manifest[key]) {
      progress('examples', 'loading');
      const [bytes] = await downloads.load([key]), bundle = JSON.parse(new TextDecoder().decode(bytes));
      if (bundle.interfaceVersion === packageVersion && Object.entries(bundle.physics).every(([key, hash]) => new URL(manifest[key].url).searchParams.get('asset') === hash)) examples = await pythonCall('load_examples', { records: bundle.examples, robot });
    }
    send('loaded', { robot, simulation: runtime().meta.simulation, examples }); frame(); return;
  }
  if (message.id !== token) return;
  if (message.type === 'pause') {
    if (!compiling) { clock.stop(); transition = null; if (playback) playback.playing = false; frame(); }
    return;
  }
  if (message.type === 'play' || message.type === 'seek') {
    if (compiling) return;
    const positions = message.positions || (playback?.track === message.track && playback?.positions);
    if (!positions) return;
    const duration = motionDuration(positions);
    playback = { positions, track: message.track, loop: message.loop, playing: message.type === 'play', time: Math.max(0, Math.min(duration, message.time)) };
    const q = new Float64Array(runtime().target.length); sample(positions, playback.time, q); moveTo(q);
    frame(); return;
  }
  if (message.type === 'motion-disconnect') {
    motionEpoch = 0;
    clearInterval(motionTimer); motionTimer = motionPositions = undefined;
    if (pendingReset) pendingReset.motionEpoch = 0;
    return;
  }
  if (message.type === 'reset') {
    if (!backend) return;
    if (compiling) {
      pendingReset = { ...message, motionEpoch: message.motionEpoch ?? pendingReset?.motionEpoch };
      if (message.motionEpoch !== undefined) motionEpoch = 0;
    } else {
      motionEpoch = message.motionEpoch ?? motionEpoch;
      clock.stop(); transition = playback = null; backend.reset(); frame();
      if (motionEpoch) {
        sendMotion();
        motionTimer ??= setInterval(sendMotion, 10);
      }
    }
    return;
  }
  if (message.type !== 'call') return;
  if (message.method === 'measure_pose') {
    try {
      const poses = message.value;
      if (!Array.isArray(poses) || poses.length < 1 || poses.length > 8) throw new Error('每次须提供 1–8 个姿态');
      send('result', { request: message.request, value: poses.map(measurePose) });
    } catch (error) { send('result', { request: message.request, error: error.message }); }
    return;
  }
  clock.stop(); transition = null; if (playback) playback.playing = false;
  compiling = true; frame();
  try {
    let value;
    if (message.method === 'compile') {
      value = await validate(await pythonCall('compile_motion', { source: message.value.source, mode: message.value.mode || 'script', robot }));
      value.output = request.output();
    } else if (message.method === 'export' || message.method === 'import') {
      value = await motionPackage(message.method, message.value);
    } else throw new Error('未知运行工具');
    send('result', { request: message.request, value });
  } catch (error) { send('result', { request: message.request, error: error.stack || error.message, output: request.output() }); }
  finally {
    compiling = false;
    if (pendingReset) {
      const reset = pendingReset; pendingReset = null;
      await request(reset);
    } else frame();
  }
}

self.onmessage = ({ data }) => { request(data).catch((error) => send('error', { message: error.stack || error.message })); };
