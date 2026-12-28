import { unzipSync } from 'fflate';

export function decodeIdle(bytes) {
  const files = unzipSync(bytes, { filter: (file) => !file.name.startsWith('body_') });
  function array(key, Type = Float32Array) {
    const file = files[key + '.npy'];
    const start = 10 + new DataView(file.buffer, file.byteOffset).getUint16(8, true);
    return new Type(file.buffer, file.byteOffset + start, (file.length - start) / Type.BYTES_PER_ELEMENT);
  }
  const start = Number(array('loop_start', BigInt64Array)[0]);
  const end = Number(array('loop_end', BigInt64Array)[0]);
  const names = array('joint_names', Uint32Array);
  const width = array('joint_pos').length / (array('gripper_pos').length / 2);
  const size = names.length / width;
  const loop = (key, columns) => array(key).subarray(start * columns, end * columns);
  const joints = Array.from({ length: width }, (_, i) =>
    String.fromCodePoint(...names.subarray(i * size, (i + 1) * size)).replace(/\0+$/, ''),
  );
  return {
    frames: end - start,
    entry: start,
    desk: array('desk', Float64Array)[1],
    entryPosition: array('joint_pos').subarray(0, (start + 1) * width),
    entryVelocity: array('joint_vel').subarray(0, (start + 1) * width),
    fps: array('fps')[0],
    joints,
    position: loop('joint_pos', width),
    velocity: loop('joint_vel', width),
    gripper: loop('gripper_pos', 2),
    wuji_hand2: loop('hand_pos', 40),
  };
}

let motion;
export async function loadIdle() {
  if (!motion) {
    const response = await fetch(new URL('./idle.npz', import.meta.url));
    if (!response.ok) throw Error('Cannot load OS idle motion: ' + response.status);
    motion = decodeIdle(new Uint8Array(await response.arrayBuffer()));
  }
  return motion;
}

export function idlePreview(motion, joints) {
  const body = motion.joints.length;
  const channels = joints.map((name, i) => {
    if (i < body) return [motion.position, body, motion.joints.indexOf(name)];
    const side = name.includes('left') ? 0 : 1;
    const first = joints.indexOf(side ? 'right/r_thumb_cmc_flex' : 'left/l_thumb_cmc_flex');
    return [motion.wuji_hand2, 40, side * 20 + i - first];
  });
  if (channels.some((channel) => channel[2] < 0)) throw Error('Invalid preview robot');
  return (seconds, target) => {
    const time = (seconds * motion.fps) % motion.frames;
    const frame = Math.floor(time),
      next = (frame + 1) % motion.frames,
      fraction = time - frame;
    for (let i = 0; i < channels.length; i++) {
      const [values, width, column] = channels[i];
      const start = values[frame * width + column];
      target[i] = start + (values[next * width + column] - start) * fraction;
    }
    return target;
  };
}
