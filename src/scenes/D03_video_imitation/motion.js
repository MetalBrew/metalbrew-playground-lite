import { msg } from '../../locales/index.js';
import { loadModels, initMujoco } from '../../simulation/engine.js';
import { initQP } from '../../simulation/qp.js';
import { smoothVideoTrajectory } from './trajectory.js';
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
  const positions = collision.home.slice();
  let lastPose = collision.home, retargeted = false;
  function retarget(xyz, angles, start, end, hands, onFrame) {
    retargeted = true;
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
      const values = [clamp(wrap(Math.atan2(face[1], Math.max(.1, face[0])) - yaw) * .6, -.58, .58),
        clamp((Math.atan2(head[0], Math.max(.3, head[2])) - pitch) * .78, -.46, .46)];
      orientation.forEach(([address, min, max], i) => { data.qpos[address] = clamp(values[i], min, max); });
      fitFingers(observations, previous);
      lastPose = collision.fit(lastPose);
      previous.set(data.qpos);
      angles.set(lastPose, frame * addresses.length);
      if (onFrame) onFrame(frame, ...upperBody.compare(target));
    }
  }
  function applyPose(target) {
    collision.set(target);
    if (!collision.clear()) {
      collision.fit(positions);
      kinematics();
    }
    addresses.forEach((address, j) => { positions[j] = data.qpos[address]; });
    retargeted = false;
  }
  function snapshot() {
    if (retargeted) {
      collision.set(positions);
      kinematics();
      retargeted = false;
    }
    const origins = data.xpos, rotations = data.xquat;
    for (let i = 0; i < model.nbody; i++) {
      const out = (meta.render_bodies?.[i] ?? i) * 7;
      for (let j = 0; j < 3; j++) poses[out + j] = origins[i * 3 + j];
      for (let j = 0; j < 4; j++) poses[out + 3 + j] = rotations[i * 4 + j];
    }
    return poses;
  }
  return {
    smoothTrack(track, progress) {
      return smoothVideoTrajectory(track, robot.joint_names, (pose) => {
        retargeted = true;
        return collision.correct(pose);
      }, progress);
    },
    retarget, applyPose, snapshot, positions, count: addresses.length, jointNames: robot.joint_names,
    initialPositions: collision.home,
    dispose() { collision.dispose(); qp.dispose(); data.delete(); model.delete(); },
  };
}

export function loadRobotMotion(mj, bytes, meta, qp, options) {
  let model, data;
  try {
    [model] = loadModels(mj, bytes, msg.video.modelFailed);
    data = new mj.MjData(model);
    return createRobotMotion(mj, model, data, meta, qp, options);
  } catch (error) {
    data?.delete();
    model?.delete();
    qp.dispose();
    throw error;
  }
}

export async function prepareRobotMotion(downloads, scene) {
  const files = [`scenes/${scene}/physics.mjb`, `scenes/${scene}/physics.json`];
  const resources = [...files, 'physics/daqp.mjs', 'physics/daqp.wasm'];
  try {
    const [mj, [bytes]] = await Promise.all([initMujoco(downloads), downloads.load(resources)]);
    const meta = downloads.json(files[1]);
    return loadRobotMotion(mj, bytes, meta, await initQP(downloads));
  } finally { downloads.release(['mujoco', ...resources]); }
}
