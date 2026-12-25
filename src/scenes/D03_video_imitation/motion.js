import { msg } from '../../locales/index.js';
import { loadModels, initMujoco } from '../../simulation/engine.js';
import { createStudioBias } from '../../simulation/studio-bias.js';
import { initQP } from '../../simulation/qp.js';
import { smoothVideoTrajectory } from './trajectory.js';
import { createCollisionFit } from './collision-fit.js';
import { clamp, difference, unit } from './direction-fit.js';
import { createHandMotion } from './hand-motion.js';
import { cameraToRobot, createUpperBodyMotion } from './upper-body-motion.js';

export const poseRate = 24;
const joints = 17 * 3;

function headDirection({ xy, xyz, aspect }, offset) {
  const neck = unit(cameraToRobot(difference(xyz, offset + 30, offset + 24)));
  const face = cameraToRobot(difference(xyz, offset + 27, offset + 30));
  const leftEar = offset + 9,
    rightEar = offset + 12;
  const dx = (xy[leftEar] - xy[rightEar]) * 0.5;
  const dy = ((xy[leftEar + 1] - xy[rightEar + 1]) * 0.5) / aspect;
  const confidence = Math.min(xy[offset + 2], xy[leftEar + 2], xy[rightEar + 2]);
  const weight = dx > 0.005 ? clamp((confidence - 0.3) / 0.5, 0, 1) : 0;
  let yaw = Math.atan2(face[1], Math.max(0.04, face[0]));
  let pitch = Math.atan2(neck[0], Math.max(0.3, neck[2]));
  if (weight) {
    const span = dx * dx + dy * dy;
    const x = xy[offset] - xy[leftEar] + dx;
    const y = (xy[offset + 1] - xy[leftEar + 1]) / aspect + dy;
    yaw += weight * (Math.atan2(x * dx + y * dy, span) - yaw);
    pitch += 0.8 * weight * (Math.atan2(y * dx - x * dy, span) - 0.16 - pitch);
  }
  return [Math.cos(yaw), Math.sin(yaw), -Math.tan(clamp(pitch, -0.85, 0.85))];
}

function createRobotMotion(mj, model, data, meta, qp, { jointMargin = 0, subdivisions } = {}) {
  const { controlled_q: addresses, robot } = meta;
  const init = Float64Array.from(meta.initial.qpos.flat());
  const poses = Float32Array.from(meta.render_initial ?? new Float32Array(model.nbody * 7));
  const limits = (name) => {
    const index = robot.joint_names.indexOf(name);
    return [addresses[index], robot.lower[index] + jointMargin, robot.upper[index] - jointMargin];
  };
  const kinematics = () => mj.mj_kinematics(model, data);
  const [headYaw, headPitch] = ['head_yaw_joint', 'head_pitch_joint'].map((name) => limits(name)[0]);
  const torso = 9 * mj.mj_name2id(model, mj.mjtObj.mjOBJ_BODY.value, 'waist_pitch_link');
  const previous = init.slice();
  data.qpos.set(init);
  const handConstraints = [];
  const addConstraint = (terms, lower, upper) => {
    const row = new Float64Array(addresses.length);
    for (const [address, coefficient] of terms) row[addresses.indexOf(address)] = coefficient;
    handConstraints.push({ row: Array.from(row), lower, upper });
  };
  const {
    hands: handGeometry,
    observe,
    fitFingers,
    bounds: handBounds,
  } = createHandMotion(mj, model, data, limits, init, kinematics, addConstraint);
  const upperBody = createUpperBodyMotion(mj, model, data, limits, kinematics, handGeometry);
  const lower = robot.lower.map((value) => value + jointMargin),
    upper = robot.upper.map((value) => value - jointMargin);
  const maxStep = addresses.map(() => 0.26);
  for (const [address, min, max] of handBounds) {
    const i = addresses.indexOf(address);
    lower[i] = min;
    upper[i] = max;
    maxStep[i] = robot.joint_names[i].includes('/') ? 0.42 : 0.29;
  }
  const collision = createCollisionFit(mj, model, data, meta, qp, {
    lower,
    upper,
    maxStep,
    coupled: handConstraints,
    subdivisions,
  });
  const bias = createStudioBias(mj, { model, data, meta });
  const positions = collision.home.slice();
  let lastPose = collision.home,
    retargeted = false;
  function retarget(source, angles, start, end, onFrame) {
    retargeted = true;
    if (start === 0) {
      previous.set(init);
      lastPose = collision.home;
    }
    for (let frame = start; frame < end; frame++) {
      const offset = frame * joints;
      data.qpos.set(previous);
      const observations = observe(source.handFrames, frame);
      const target = upperBody.fit(source.xyz, frame, observations, previous);
      kinematics();
      const [x, y, z] = headDirection(source, offset);
      const rotation = data.xmat;
      const local = (i) =>
        x * rotation[torso + i] + y * rotation[torso + 3 + i] + z * rotation[torso + 6 + i];
      const forward = local(0),
        lateral = local(1);
      data.qpos[headYaw] = clamp(Math.atan2(lateral, Math.max(0.1, forward)), -1.1, 1.1);
      data.qpos[headPitch] = clamp(Math.atan2(-local(2), Math.hypot(forward, lateral)), -0.72, 0.72);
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
    const qpos = data.qpos;
    for (let j = 0; j < addresses.length; j++) positions[j] = qpos[addresses[j]];
    retargeted = false;
  }
  function snapshot() {
    if (retargeted) {
      collision.set(positions);
      kinematics();
      retargeted = false;
    }
    const origins = data.xpos,
      rotations = data.xquat;
    for (let i = 0; i < model.nbody; i++) {
      const out = (meta.render_bodies?.[i] ?? i) * 7;
      for (let j = 0; j < 3; j++) poses[out + j] = origins[i * 3 + j];
      for (let j = 0; j < 4; j++) poses[out + 3 + j] = rotations[i * 4 + j];
    }
    return poses;
  }
  return {
    smoothTrack(track, progress) {
      return smoothVideoTrajectory(
        track,
        robot.joint_names,
        (pose) => {
          retargeted = true;
          return collision.correct(pose);
        },
        progress,
      );
    },
    metadata: robot,
    bias,
    retarget,
    applyPose,
    setPose(target) {
      collision.set(target);
      kinematics();
      for (let i = 0; i < positions.length; i++) positions[i] = target[i];
      retargeted = false;
    },
    snapshot,
    positions,
    count: addresses.length,
    jointNames: robot.joint_names,
    initialPositions: collision.home,
    dispose() {
      bias.dispose();
      collision.dispose();
      qp.dispose();
      data.delete();
      model.delete();
    },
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
    const [mj, [bytes], qp] = await Promise.all([
      initMujoco(downloads),
      downloads.load(files),
      initQP(downloads),
    ]);
    return loadRobotMotion(mj, bytes, downloads.json(files[1]), qp);
  } finally {
    downloads.release(['mujoco', ...resources]);
  }
}