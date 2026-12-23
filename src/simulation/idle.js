import { unzipSync } from 'fflate';

export function decodeIdle(bytes) {
  const files = unzipSync(bytes, { filter: file => !file.name.startsWith('body_') });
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
    String.fromCodePoint(...names.subarray(i * size, (i + 1) * size)).replace(/\0+$/, ''));
  return {
    frames: end - start, fps: array('fps')[0], joints,
    position: loop('joint_pos', width), velocity: loop('joint_vel', width),
    gripper: loop('gripper_pos', 2), wuji_hand2: loop('hand_pos', 40),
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
  const columns = joints.slice(0, body).map(name => motion.joints.indexOf(name));
  if (columns.includes(-1) || joints.length !== body + 40) throw Error('Invalid preview robot');
  return (seconds, target) => {
    const frame = Math.floor(seconds * motion.fps) % motion.frames;
    for (let i = 0; i < body; i++) target[i] = motion.position[frame * body + columns[i]];
    const offset = frame * 40;
    target.set(motion.wuji_hand2.subarray(offset + 20, offset + 40), body);
    target.set(motion.wuji_hand2.subarray(offset, offset + 20), body + 20);
    return target;
  };
}
