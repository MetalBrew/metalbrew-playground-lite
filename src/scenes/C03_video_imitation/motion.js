import { initMujoco } from '../../engine.js';

export const poseRate = 24;
const joints = 17 * 3;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const difference = (array, a, b) => [array[a] - array[b], array[a + 1] - array[b + 1], array[a + 2] - array[b + 2]];
const unit = (vector) => {
  const length = Math.hypot(...vector);
  return length > 1e-6 ? vector.map((value) => value / length) : [0, 0, 0];
};
const cameraToRobot = ([x, y, z]) => [-z, x, -y];
const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
const wrap = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));

function solve(matrix, values) {
  for (let j = 0; j < values.length; j++) {
    for (let i = j + 1; i < values.length; i++) {
      const scale = matrix[i][j] / matrix[j][j];
      for (let k = j + 1; k < values.length; k++) matrix[i][k] -= matrix[j][k] * scale;
      values[i] -= values[j] * scale;
    }
  }
  for (let j = values.length - 1; j >= 0; j--) {
    for (let k = j + 1; k < values.length; k++) values[j] -= matrix[j][k] * values[k];
    values[j] /= matrix[j][j];
  }
  return values;
}

function fitArm(arm, pose, offset, previous, data, kinematics) {
  const { joint, anchor, human, lower, upper } = arm;
  const target = [1, 2].flatMap((i) => unit(cameraToRobot(difference(pose, offset + human[i] * 3, offset + human[i - 1] * 3))));
  const current = joint.map((addr) => data.qpos[addr]);
  const directions = () => {
    kinematics();
    const points = data.xanchor;
    return [1, 2].flatMap((i) => unit(difference(points, anchor[i], anchor[i - 1])));
  };
  for (let step = 0; step < 7; step++) {
    const base = directions(), residual = target.map((value, i) => value - base[i]);
    const gradient = joint.map((addr, j) => {
      data.qpos[addr] = current[j] + 1e-4;
      const slope = directions().map((value, i) => (value - base[i]) * 1e4);
      data.qpos[addr] = current[j];
      return slope;
    });
    const damping = .035, continuity = .012, twist = .012;
    const update = solve(gradient.map((a, i) => gradient.map((b, j) => dot(a, b) + (i === j ? damping + continuity + (i === 2 ? twist : 0) : 0))),
      gradient.map((slope, i) => dot(slope, residual) + continuity * (previous[joint[i]] - current[i]) - (i === 2 ? twist * current[i] : 0)));
    joint.forEach((addr, i) => { data.qpos[addr] = current[i] = clamp(current[i] + clamp(update[i], -.36, .36), lower[i], upper[i]); });
    if (Math.hypot(...update) < .002) break;
  }
}

export function createRobotMotion(mj, model, meta) {
  const data = new mj.MjData(model);
  const { controlled_q: addresses, robot } = meta;
  const init = Float64Array.from(meta.initial.qpos.flat());
  const poses = Float32Array.from(meta.render_initial ?? new Float32Array(model.nbody * 7));
  const limits = (name) => {
    const index = robot.joint_names.indexOf(name);
    return [addresses[index], robot.lower[index], robot.upper[index]];
  };
  const kinematics = () => mj.mj_kinematics(model, data);
  const arms = [['left', [11, 12, 13]], ['right', [14, 15, 16]]].map(([side, human]) => {
    const names = ['shoulder_pitch', 'shoulder_roll', 'shoulder_yaw', 'elbow'].map((joint) => `${side}_${joint}_joint`);
    const bounds = names.map(limits);
    const anchor = [names[0], names[3], `${side}_wrist_roll_joint`].map((name) => 3 * mj.mj_name2id(model, mj.mjtObj.mjOBJ_JOINT.value, name));
    return { human, anchor, joint: bounds.map(([address]) => address), lower: bounds.map(([, min]) => min), upper: bounds.map(([, , max]) => max) };
  });
  const orientation = ['waist_yaw', 'waist_roll', 'waist_pitch', 'head_yaw', 'head_pitch'].map((name) => limits(name + '_joint'));
  const previous = init.slice();
  function retarget(xyz, angles, start, end) {
    if (start === 0) {
      previous.set(init);
      for (const { joint } of arms) previous[joint[3]] = -.24;
    }
    for (let frame = start; frame < end; frame++) {
      const offset = frame * joints;
      data.qpos.set(previous);
      const shoulder = cameraToRobot(difference(xyz, offset + 33, offset + 42));
      const torso = unit(cameraToRobot(difference(xyz, offset + 24, offset)));
      const head = unit(cameraToRobot(difference(xyz, offset + 30, offset + 24)));
      const yaw = Math.atan2(-shoulder[0], shoulder[1]);
      const roll = Math.atan2(shoulder[2], Math.hypot(shoulder[0], shoulder[1]));
      const pitch = Math.atan2(torso[0], Math.max(.35, torso[2]));
      const face = unit(cameraToRobot(difference(xyz, offset + 27, offset + 30)));
      const values = [clamp(yaw, -.85, .85), clamp(roll, -.23, .23), clamp(pitch, -.28, .28),
        clamp(wrap(Math.atan2(face[1], Math.max(.1, face[0])) - yaw) * .45, -.45, .45),
        clamp((Math.atan2(head[0], Math.max(.3, head[2])) - pitch) * .65, -.4, .4)];
      orientation.forEach(([address, min, max], i) => { data.qpos[address] = clamp(values[i], min, max); });
      for (const arm of arms) fitArm(arm, xyz, offset, previous, data, kinematics);
      previous.set(data.qpos);
      addresses.forEach((address, i) => { angles[frame * addresses.length + i] = previous[address]; });
    }
  }
  function sample(track, index, fraction) {
    const a = index * addresses.length, b = Math.min(a + addresses.length, track.length - addresses.length);
    addresses.forEach((address, j) => { data.qpos[address] = track[a + j] + (track[b + j] - track[a + j]) * fraction; });
    kinematics();
    const positions = data.xpos, rotations = data.xquat;
    for (let i = 0; i < model.nbody; i++) {
      const out = (meta.render_bodies?.[i] ?? i) * 7;
      for (let j = 0; j < 3; j++) poses[out + j] = positions[i * 3 + j];
      for (let j = 0; j < 4; j++) poses[out + 3 + j] = rotations[i * 4 + j];
    }
    return poses;
  }
  data.qpos.set(init);
  return { retarget, sample, count: addresses.length, dispose() { data.delete(); model.delete(); } };
}

export function loadRobotMotion(mj, bytes, meta) {
  const file = '/video-imitation.mjb', vfs = new mj.MjVFS();
  try {
    vfs.addBuffer(file.slice(1), bytes);
    const model = mj.MjModel.mj_loadModel(file.slice(1), vfs);
    if (!model) throw new Error('动作模仿模型无法载入');
    try { return createRobotMotion(mj, model, meta); }
    catch (error) { model.delete(); throw error; }
  } finally { vfs.delete(); }
}

export async function prepareRobotMotion(downloads, scene) {
  const files = [`scenes/${scene}/physics.mjb`, `scenes/${scene}/physics.json`];
  try {
    const [mj, [bytes]] = await Promise.all([initMujoco(downloads), downloads.load(files)]);
    return loadRobotMotion(mj, bytes, downloads.json(files[1]));
  } finally { downloads.release(['mujoco', ...files]); }
}
