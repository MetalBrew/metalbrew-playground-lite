import { zipSync, unzipSync } from 'fflate';
import { arrayFile, readArray, stringArray } from '../../authoring/numpy.js';
import { msg } from '../../locales/index.js';
import { adaptFrames } from '../../authoring/motion-joints.js';
import { handFrameSize } from './hand-skeleton.js';
import { skeletonWidth } from './skeleton.js';

export function decodeTrack(bytes, robot, converted) {
  let remaining = 64 * 1024 * 1024;
  const data = unzipSync(bytes, {
    filter(file) {
      if ((remaining -= file.originalSize) < 0) throw Error(msg.video.invalidData);
      return true;
    },
  });
  const names = readArray(data['joint_names.npy'], [null]);
  const [rate] = readArray(data['fps.npy'], []);
  const angles = readArray(data['joint_pos.npy'], [null, names.length]);
  const frames = angles.length / names.length;
  const projected = readArray(data['projected.npy'], [frames, skeletonWidth]);
  const projectedHands = readArray(data['projected_hands.npy'], [frames, handFrameSize]);
  if (
    !Number.isFinite(rate) ||
    rate <= 0 ||
    ![angles, projected, projectedHands].every((a) => a.every(Number.isFinite))
  )
    throw Error(msg.video.invalidData);
  const mapped = adaptFrames(names, angles, robot);
  if (!mapped) throw Error(msg.video.invalidData);
  const track = { rate, frames, angles: mapped, projected, projectedHands };
  if (mapped !== angles) converted?.(encodeTrack(track, robot));
  return track;
}

export function encodeTrack({ rate, angles, projected, projectedHands }, robot) {
  const frames = projected.length / skeletonWidth;
  return zipSync(
    {
      'joint_pos.npy': arrayFile('<f8', [frames, robot.joint_names.length], Float64Array.from(angles)),
      'joint_names.npy': stringArray(robot.joint_names),
      'fps.npy': arrayFile('<f8', [], Float64Array.of(rate)),
      'loop.npy': arrayFile('|b1', [], Uint8Array.of(0)),
      'source.npy': stringArray('video'),
      'robot.npy': stringArray(robot.id),
      'projected.npy': arrayFile('<f4', [frames, skeletonWidth], Float32Array.from(projected)),
      'projected_hands.npy': arrayFile(
        '<f4',
        [frames, handFrameSize],
        new Float32Array(projectedHands ?? frames * handFrameSize),
      ),
    },
    { level: 3 },
  );
}
