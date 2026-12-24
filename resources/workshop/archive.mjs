import { layout } from '../../src/workspace/layout.js';
import { unzipSync, strFromU8, zipSync, strToU8 } from 'fflate';

export const coverPath = 'scene/ui/preview.webp';
export const maxPackage = 4 * 1024 * 1024;
export const agreement = '2026-12-22.1';

export const cadCacheSuffix = '.lite.obj.gz';
export const cadCacheName = 'lite-cad-v1.obj';
export function isCADCache(path, data) {
  return (
    path.endsWith(cadCacheSuffix) &&
    /\.(step|stp|iges|igs|brep)$/i.test(path.slice(0, -cadCacheSuffix.length)) &&
    data instanceof Uint8Array &&
    data[0] === 31 &&
    data[1] === 139 &&
    data[3] === 8 &&
    strFromU8(data.subarray(10, 11 + cadCacheName.length)) === cadCacheName + '\0'
  );
}

function checkPath(path) {
  if (
    !path ||
    path.length > 512 ||
    /^[a-z]:/i.test(path) ||
    /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(path) ||
    path.includes('\\') ||
    path.split('/').some((s) => !s || ['.', '..', '__proto__', '__pycache__'].includes(s))
  )
    throw Error('Invalid ZIP path');
}

export function pack(files) {
  const entries = Object.create(null);
  for (const [path, data] of files) {
    checkPath(path);
    entries[path + (data === null ? '/' : '')] =
      typeof data === 'string' ? strToU8(data) : (data ?? new Uint8Array());
  }
  return zipSync(entries, { level: 4 });
}

export function unpack(data) {
  const names = new Set();
  let total = 0;
  return unzipSync(data, {
    filter({ name, originalSize, size, compression }) {
      if (!Number.isSafeInteger(originalSize) || originalSize < 0 || (!compression && size !== originalSize))
        throw Error('Invalid ZIP size');
      const path = name.replace(/\/$/, '');
      checkPath(path);
      if (names.has(path)) throw Error('Duplicate ZIP path');
      names.add(path);
      total += originalSize;
      if (names.size > 3000 || total > 128 * 1024 * 1024)
        throw Error('Workspace exceeds 128 MiB or 3000 entries');
      return true;
    },
  });
}

const vector = (values, length) =>
  Array.isArray(values) && values.length > 0 && values.length === length && values.every(Number.isFinite);

export function checkModel(mode, folder, robot, view, gltf) {
  const workcell = mode === 'workcell';
  const pose = workcell ? robot?.initial?.qpos : robot?.home;
  const invalid = [];
  if (!Number.isFinite(robot?.dt) || robot.dt <= 0) invalid.push('dt (positive number)');
  if (!vector(pose, pose?.length)) invalid.push(workcell ? 'initial.qpos' : 'home');
  if (workcell) {
    if (!Array.isArray(robot?.driven_q)) invalid.push('driven_q');
    if (!robot?.layout) invalid.push('layout');
  } else {
    if (!Array.isArray(robot?.joints) || robot.joints.length !== pose?.length)
      invalid.push('joints (match home)');
    if (!vector(robot?.qadr, pose?.length)) invalid.push('qadr (match home)');
  }
  if (invalid.length)
    throw Error(
      'Invalid ' + folder + 'robot.json for ' + mode + ' · missing or invalid ' + invalid.join(', '),
    );
  for (const camera of view.detailCamera ? [view.camera, view.detailCamera] : [view.camera]) {
    if (
      !vector(camera?.position, 3) ||
      !vector(camera.target, 3) ||
      camera.position.every((value, i) => value === camera.target[i])
    )
      throw Error('Invalid ' + folder + 'camera.json');
  }
  if (
    gltf?.asset?.version !== '2.0' ||
    !gltf.scenes?.[gltf.scene ?? 0] ||
    !Array.isArray(gltf.nodes) ||
    !Array.isArray(gltf.buffers)
  ) {
    throw Error('Invalid ' + folder + 'scene.gltf');
  }
}

export function checkPackage(bytes) {
  if (bytes.length > maxPackage) throw Error('WorkShop ZIP > 4 MiB');
  const files = unpack(bytes);
  for (const path of Object.keys(files)) {
    if (isCADCache(path, files[path]) && files[path.slice(0, -cadCacheSuffix.length)])
      throw Error('Remove generated CAD cache: ' + path);
    if (/(^|\/)(\.env(\..*)?|\.git|\.ssh|id_rsa|.*\.(pem|p12|key))(\/|$)/i.test(path))
      throw Error('Private file: ' + path);
  }
  function read(path) {
    if (!files[path]?.length) throw Error('Missing ' + path);
    return strFromU8(files[path]);
  }
  if (files['playground.json']?.length > 256 * 1024) throw Error('Invalid manifest size');
  const config = JSON.parse(read('playground.json'));
  layout(config);
  if (
    !['dynamics', 'workcell'].includes(config.mode) ||
    !config.model ||
    typeof config.home !== 'string' ||
    !config.home.includes('{lang}')
  )
    throw Error('Invalid playground.json');
  for (const lang of ['zh', 'en']) {
    if (!config.title?.[lang]?.trim() || !config.summary?.[lang]?.trim())
      throw Error('Missing title / summary · ' + lang);
    if (!read(config.home.replace('{lang}', lang)).trim()) throw Error('Empty home · ' + lang);
  }
  read(config.scene);
  read(config.objects);
  const tools = config.effectors ?? [config.effector];
  if (
    !Array.isArray(tools) ||
    !tools.length ||
    tools.length > 2 ||
    tools.some((tool) => tool && !['hand', 'gripper'].includes(tool))
  )
    throw Error('Invalid effectors');
  for (const tool of tools) {
    const folder = 'scene/models/' + (tool === 'hand' ? 'hand/' : '');
    const get = (file) => JSON.parse(read(folder + file));
    checkModel(config.mode, folder, get('robot.json'), get('camera.json'), get('scene.gltf'));
  }
  const cover = files[coverPath];
  if (
    cover &&
    (cover.length > 300000 ||
      strFromU8(cover.slice(0, 4)) !== 'RIFF' ||
      strFromU8(cover.slice(8, 12)) !== 'WEBP')
  )
    throw Error('Invalid preview');
  return { config, paths: Object.keys(files), cover };
}
