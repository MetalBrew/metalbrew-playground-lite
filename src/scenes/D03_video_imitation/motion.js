import { initMujoco } from '../../engine.js';
import { initQP } from '../../qp.js';
import { createCollisionFit } from './collision-fit.js';
import { clamp, difference, unit } from './direction-fit.js';
import { createHandMotion } from './hand-motion.js';
import { cameraToRobot, createUpperBodyMotion } from './upper-body-motion.js';

export const poseRate = 24;
const joints = 17 * 3;
const wrap = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));

function createRobotMotion(mj, model, data, meta, qp, { jointMargin = 0, subdivisions } = {}) {
  const { controlled_q: addresses, robot } = meta;
  const init = Float64Array.from(meta.initial.qpos.flat());
  const poses = Float32Array.from(meta.render_initial ?? new Float32Array(model.nbody * 7));
  const limits = (name) => {
    const index = robot.joint_names.indexOf(name);
    return [addresses[index], robot.lower[index] + jointMargin, robot.upper[index] - jointMargin];
  };
  const kinematics = () => mj.mj_kinematics(model, data);
  const orientation = ['head_yaw', 'head_pitch'].map((name) => limits(name + '_joint'));
  const [waistYaw, waistPitch] = ['waist_yaw_joint', 'waist_pitch_joint'].map((name) => limits(name)[0]);
  const previous = init.slice();
  data.qpos.set(init);
  const handConstraints = [];
  const addConstraint = (terms, lower, upper) => {
    const row = new Float64Array(addresses.length);
    for (const [address, coefficient] of terms) row[addresses.indexOf(address)] = coefficient;
    handConstraints.push({ row: Array.from(row), lower, upper });
  };
  const { hands: handGeometry, observe, fitFingers, bounds: handBounds } =
    createHandMotion(mj, model, data, limits, init, kinematics, addConstraint);
  const upperBody = createUpperBodyMotion(mj, model, data, limits, kinematics, handGeometry);
  const lower = robot.lower.map((value) => value + jointMargin), upper = robot.upper.map((value) => value - jointMargin);
  const maxStep = addresses.map(() => .26);
  for (const [address, min, max] of handBounds) {
    const i = addresses.indexOf(address);
    lower[i] = min;
    upper[i] = max;
    maxStep[i] = .21;
  }
  const collision = createCollisionFit(mj, model, data, meta, qp, { lower, upper, maxStep, coupled: handConstraints, subdivisions });
  let lastPose = collision.home, sampledTrack, sampledIndex, sampledFraction;
  function retarget(xyz, angles, start, end, hands, onFrame) {
    sampledTrack = undefined;
    if (start === 0) {
      previous.set(init);
      lastPose = collision.home;
    }
    for (let frame = start; frame < end; frame++) {
      const offset = frame * joints;
      data.qpos.set(previous);
      const observations = observe(hands, frame);
      const target = upperBody.fit(xyz, frame, observations, previous);
      const yaw = data.qpos[waistYaw], pitch = data.qpos[waistPitch];
      const head = unit(cameraToRobot(difference(xyz, offset + 30, offset + 24)));
      const face = unit(cameraToRobot(difference(xyz, offset + 27, offset + 30)));
      const values = [clamp(wrap(Math.atan2(face[1], Math.max(.1, face[0])) - yaw) * .45, -.45, .45),
        clamp((Math.atan2(head[0], Math.max(.3, head[2])) - pitch) * .65, -.4, .4)];
      orientation.forEach(([address, min, max], i) => { data.qpos[address] = clamp(values[i], min, max); });
      fitFingers(observations, previous);
      lastPose = collision.fit(lastPose);
      previous.set(data.qpos);
      angles.set(lastPose, frame * addresses.length);
      if (onFrame) onFrame(frame, ...upperBody.compare(target));
    }
  }
  function sample(track, index, fraction) {
    if (track === sampledTrack && index === sampledIndex && fraction === sampledFraction) return;
    sampledTrack = track; sampledIndex = index; sampledFraction = fraction;
    const a = index * addresses.length, b = Math.min(a + addresses.length, track.length - addresses.length);
    addresses.forEach((address, j) => { data.qpos[address] = track[a + j] + (track[b + j] - track[a + j]) * fraction; });
    if (!collision.clear()) {
      const endpoint = track.subarray(a, a + addresses.length);
      collision.set(endpoint);
      if (!collision.clear()) { collision.set(collision.home); kinematics(); }
    }
  }
  function snapshot() {
    const positions = data.xpos, rotations = data.xquat;
    for (let i = 0; i < model.nbody; i++) {
      const out = (meta.render_bodies?.[i] ?? i) * 7;
      for (let j = 0; j < 3; j++) poses[out + j] = positions[i * 3 + j];
      for (let j = 0; j < 4; j++) poses[out + 3 + j] = rotations[i * 4 + j];
    }
    return poses;
  }
  return {
    retarget, sample, snapshot, count: addresses.length, jointNames: robot.joint_names,
    initialPositions: Array.from(addresses, (address) => init[address]),
    positions() { return Array.from(addresses, (address) => data.qpos[address]); },
    dispose() { collision.dispose(); qp.dispose(); data.delete(); model.delete(); },
  };
}

export function loadRobotMotion(mj, bytes, meta, qp, options) {
  const file = '/video-imitation.mjb', vfs = new mj.MjVFS();
  try {
    mj.FS.writeFile(file, bytes);
    const model = mj.MjModel.mj_loadModel(file, vfs);
    if (!model) throw new Error('动作模仿模型无法载入');
    const data = new mj.MjData(model);
    try { return createRobotMotion(mj, model, data, meta, qp, options); }
    catch (error) { data.delete(); model.delete(); throw error; }
  } catch (error) { qp.dispose(); throw error; }
  finally {
    vfs.delete();
    if (mj.FS.analyzePath(file).exists) mj.FS.unlink(file);
  }
}

export async function prepareRobotMotion(downloads, scene) {
  const files = [`scenes/${scene}/physics.mjb`, `scenes/${scene}/physics.json`];
  const resources = ['mujoco', ...files, 'physics/daqp.mjs', 'physics/daqp.wasm'];
  try {
    await downloads.load(resources);
    const mj = await initMujoco(downloads);
    const meta = downloads.json(files[1]);
    const qp = await initQP(downloads);
    return loadRobotMotion(mj, downloads.bytes(files[0]), meta, qp);
  } finally { downloads.release(resources); }
}
