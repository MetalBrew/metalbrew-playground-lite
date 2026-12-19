import { readFileSync, writeFileSync } from 'node:fs';
import loadMujoco from '@mujoco/mujoco';
import loadDaqp from '../../../public/physics/daqp.mjs';
import { createQP } from '../../../src/simulation/qp.js';
import { handFrameSize } from '../../../src/scenes/D03_video_imitation/hand-skeleton.js';
import { loadRobotMotion } from '../../../src/scenes/D03_video_imitation/motion.js';
import { encodeTrack } from '../../../src/scenes/D03_video_imitation/track.js';
import { projectSkeleton } from '../../../src/scenes/D03_video_imitation/skeleton.js';

const [imagePoints, estimatedPose, rate, aspect, destination, estimatedHands, videoHands] = process.argv.slice(2);
const [fps, widthOverHeight] = [rate, aspect].map(Number);
if (!destination || ![fps, widthOverHeight].every((value) => Number.isFinite(value) && value > 0)) {
  throw new Error('用法：node resources/scenes/D03_video_imitation/pack.mjs <2D float32> <3D float32> <帧率> <视频宽高比> <输出 .bin> [手部 3D float32] [手部视频空间 float32]');
}
const model = new URL('../../../public/scenes/D01_motion_generation/', import.meta.url);
const mj = await loadMujoco();
const qp = createQP(await loadDaqp({ wasmBinary: readFileSync(new URL('../../../public/physics/daqp.wasm', import.meta.url)) }));
const robot = loadRobotMotion(mj, readFileSync(new URL('physics.mjb', model)), JSON.parse(readFileSync(new URL('physics.json', model), 'utf8')), qp, { jointMargin: .04, subdivisions: 48 });
try {
  const read = (name) => new Float32Array(Uint8Array.from(readFileSync(name)).buffer);
  const xy = read(imagePoints), xyz = read(estimatedPose), frames = xy.length / 51;
  if (!Number.isInteger(frames) || !frames || xyz.length !== xy.length || !xy.every(Number.isFinite) || !xyz.every(Number.isFinite)) {
    throw new Error('每帧需要 17 个 COCO 图像坐标（含置信度）和 17 个 H36M 3D 坐标');
  }
  const angles = new Float32Array(frames * robot.count);
  const hands = estimatedHands ? read(estimatedHands) : null;
  const handPoints = videoHands ? read(videoHands) : null;
  if ([hands, handPoints].some((points) => points && (points.length !== frames * handFrameSize || !points.every(Number.isFinite)))) {
    throw new Error('手部关键点数据与视频帧数不一致');
  }
  robot.retarget({ xy, xyz, aspect: widthOverHeight, handFrames: hands }, angles, 0, frames);
  if (!angles.every(Number.isFinite)) throw new Error('机器人轨迹含有无效关节角');
  const skeleton = projectSkeleton(xy, xyz, widthOverHeight, handPoints);
  writeFileSync(destination, encodeTrack({ rate: fps, angles: await robot.smoothTrack({ rate: fps, frames, angles }), ...skeleton }));
} finally { robot.dispose(); }
