import { workspacePanels } from '../../src/workspace/panels.js';
import { layout } from '../../src/workspace/layout.js';
import { unzipSync, strFromU8, zipSync, strToU8 } from 'fflate';

export const coverPath = 'scene/ui/preview.webp';
export const motionCover = 'preview.webp';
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

export function unpack(data, maxBytes = 128 * 1024 * 1024) {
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
      if (names.size > 3000 || total > maxBytes) throw Error('Archive exceeds size or entry limit');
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

function checkMotion(files, read) {
  const allowed = ['motion.json', 'motion.npz', 'metadata.json', 'speech.flac', motionCover];
  if (
    Object.keys(files).some((path) => !allowed.includes(path)) ||
    Object.values(files).reduce((sum, file) => sum + file.length, 0) > 32 * 1024 * 1024
  )
    throw Error('Invalid motion files');
  const meta = JSON.parse(read('metadata.json'));
  const clip = JSON.parse(read('motion.json'));
  if (
    typeof meta.name !== 'string' ||
    !meta.name.trim() ||
    meta.name.length > 60 ||
    !Number.isSafeInteger(meta.version) ||
    meta.version < 1 ||
    meta.interfaceVersion !== 1 ||
    !meta.robot ||
    meta.modelVersion == null ||
    meta.validation?.passed !== true ||
    (meta.speech != null) !== !!files['speech.flac']?.length ||
    (files['speech.flac']?.length ?? 0) > 44 + 120 * 24000 * 2
  )
    throw Error('Invalid motion metadata');
  if (
    !Number.isFinite(clip.duration) ||
    clip.duration <= 0 ||
    clip.duration > 120 ||
    typeof clip.loop !== 'boolean' ||
    !clip.tracks ||
    typeof clip.tracks !== 'object' ||
    Array.isArray(clip.tracks) ||
    !Object.keys(clip.tracks).length ||
    Object.values(clip.tracks).some(
      (track) => !Array.isArray(track) || track.length < 2 || track.some((point) => !vector(point, 2)),
    )
  )
    throw Error('Invalid motion tracks');
  const arrays = unpack(files['motion.npz'], 32 * 1024 * 1024);
  const required = ['joint_pos.npy', 'joint_names.npy', 'fps.npy', 'loop.npy', 'robot.npy'];
  if (
    Object.keys(arrays).some((name) => !required.includes(name) && name !== 'source.npy') ||
    required.some(
      (name) =>
        !arrays[name] || arrays[name][0] !== 147 || strFromU8(arrays[name].subarray(1, 6)) !== 'NUMPY',
    )
  )
    throw Error('Invalid motion NPZ');
  return meta;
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
  const kind = files['playground.json'] ? 'project' : 'motion';
  const cover = files[kind === 'motion' ? motionCover : coverPath];
  if (
    cover &&
    (cover.length > 300000 ||
      strFromU8(cover.slice(0, 4)) !== 'RIFF' ||
      strFromU8(cover.slice(8, 12)) !== 'WEBP')
  )
    throw Error('Invalid preview');
  const info = { kind, paths: Object.keys(files), cover };
  if (kind === 'motion') return { ...info, config: checkMotion(files, read) };
  if (files['playground.json']?.length > 256 * 1024) throw Error('Invalid manifest size');
  const config = JSON.parse(read('playground.json'));
  layout(config);
  workspacePanels(config, read);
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
  const folder = 'scene/models/';
  const get = (file) => JSON.parse(read(folder + file));
  checkModel(config.mode, folder, get('robot.json'), get('camera.json'), get('scene.gltf'));
  return { ...info, config };
}
