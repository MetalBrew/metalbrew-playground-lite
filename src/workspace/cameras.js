export function cameraSide(key) {
  return key.replace(/_wrist_camera$/, '');
}

export const defaultCameraFov = 60;
export const overhead = { id: 'Top', position: [0.4, 0, 1.32], target: [0.4, 0, 0.74], fov: 84 };

export function cameraChannels(names, key = (name) => name.split('/').at(-1)) {
  const byKey = new Map(names.map((name) => [key(name), name]));
  const channels = [];
  for (const side of [1, 0, 2]) {
    const id = ['left_wrist_camera', 'right_wrist_camera', 'head_camera'][side];
    const name = byKey.get(id);
    if (name) channels.push({ side, key: side === 2 ? 'head' : id, name });
  }
  return channels;
}

export function cameraLayout({ cameras = [overhead] }) {
  if (!Array.isArray(cameras)) throw Error('Expected a camera list');
  const ids = new Set();
  return cameras.map(({ id, position, target, fov = defaultCameraFov, note = '', robots = [] }) => {
    if (typeof id !== 'string' || !/^[A-Za-z][\w-]*$/.test(id) || ids.has(id))
      throw Error('Invalid or duplicate camera ID: ' + id);
    ids.add(id);
    if (
      ![position, target].every((p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)) ||
      Math.hypot(...position.map((n, i) => n - target[i])) < 0.001
    )
      throw Error('Invalid camera pose: ' + id);
    if (!Number.isFinite(fov) || fov < 1 || fov > 179) throw Error('Invalid vertical FOV: ' + id);
    if (typeof note !== 'string' || !Array.isArray(robots) || !robots.every((r) => typeof r === 'string'))
      throw Error('Invalid camera settings: ' + id);
    return { id, position: [...position], target: [...target], fov, note, robots: [...new Set(robots)] };
  });
}
