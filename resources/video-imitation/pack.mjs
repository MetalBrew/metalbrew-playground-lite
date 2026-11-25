import { readFileSync, writeFileSync } from 'node:fs';
import loadMujoco from '@mujoco/mujoco';
import { loadRobotMotion } from '../../src/scenes/C03_video_imitation/motion.js';
import { encodeTrack } from '../../src/scenes/C03_video_imitation/track.js';
import { projectSkeleton } from '../../src/scenes/C03_video_imitation/skeleton.js';

const [imagePoints, estimatedPose, rate, aspect, destination] = process.argv.slice(2);
const [fps, widthOverHeight] = [rate, aspect].map(Number);
if (!destination || ![fps, widthOverHeight].every((value) => Number.isFinite(value) && value > 0)) {
  throw new Error('用法：node resources/video-imitation/pack.mjs <2D float32> <3D float32> <帧率> <视频宽高比> <输出 .bin>');
}
const model = new URL('../../public/scenes/C01_motion_generation/', import.meta.url);
const mj = await loadMujoco();
const robot = loadRobotMotion(mj, readFileSync(new URL('physics.mjb', model)), JSON.parse(readFileSync(new URL('physics.json', model), 'utf8')));
try {
  const read = (name) => new Float32Array(Uint8Array.from(readFileSync(name)).buffer);
  const xy = read(imagePoints), xyz = read(estimatedPose), frames = xy.length / 51;
  if (!Number.isInteger(frames) || !frames || xyz.length !== xy.length || !xy.every(Number.isFinite) || !xyz.every(Number.isFinite)) {
    throw new Error('每帧需要 17 个 COCO 图像坐标（含置信度）和 17 个 H36M 3D 坐标');
  }
  const angles = new Float32Array(frames * robot.count);
  robot.retarget(xyz, angles, 0, frames);
  if (!angles.every(Number.isFinite)) throw new Error('机器人轨迹含有无效关节角');
  const projected = projectSkeleton(xy, xyz, widthOverHeight);
  writeFileSync(destination, encodeTrack({ rate: fps, projected, angles }));
} finally { robot.dispose(); }
