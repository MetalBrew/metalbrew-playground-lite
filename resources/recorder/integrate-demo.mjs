import { existsSync } from 'node:fs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { createSampler, serializeRecording, validateRecording } from '../../src/demos/trajectory.js';
import { demoCameraMounts } from './demo-camera-mounts.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const file = process.argv[2];
if (!file)
  throw new Error(
    '用法：npm run integrate:demo -- 录制文件.mbxr [--scene A03_parcel] [--trim-start 2] [--trim-end 2]',
  );
const bytes = await readFile(resolve(file));
const recording = JSON.parse(gunzipSync(bytes, { maxOutputLength: 1024 * 1048576 }).toString());
if (!/^[A-E]\d\d_\w+$/.test(recording.scene)) throw Error('Invalid recording scene');
const folder = join(root, 'src/scenes', recording.scene);
const config = JSON.parse(await readFile(join(folder, 'playground.json'), 'utf8'));
const script = join(folder, 'scripts/recording.js');
const hooks = existsSync(script) ? (await import(script)).default : {};
const spec = config.teleop && config.recording && { models: [config.model], ...config.recording, ...hooks };
const data = validateRecording(recording, spec);
const expected = process.argv.indexOf('--scene');
if (expected !== -1 && data.scene !== process.argv[expected + 1])
  throw new Error('录制文件与指定场景不一致。');
const [owner, ...variant] = data.model.split('/');
const modelDir = join(root, 'src/scenes', owner, 'runtime', ...variant);
const assetVersion = (asset) => createHash('sha256').update(asset).digest('hex').slice(0, 16);
const model = await readFile(join(modelDir, 'scene.gltf'));
const version = assetVersion(model);
if (data.modelVersion !== version) throw new Error('模型版本已变化，请先重新导出场景并重新录制。');
const gltf = JSON.parse(model);
const bodies = Math.max(...gltf.nodes.map((node) => Number(/^body_(\d+)$/.exec(node.name)?.[1] || 0))) + 1;
const metadata = await readFile(join(modelDir, 'physics.json'));
const physics = JSON.parse(metadata);
const physicsModel = await readFile(join(modelDir, 'physics.mjb'));
spec.validateVersions?.(data, assetVersion(metadata), assetVersion(physicsModel));
if (
  data.frames[0].poses.length !== bodies * 7 ||
  data.frames[0].qpos.length !== physics.initial.qpos.length ||
  data.frames[0].skins.length !== physics.skin.length ||
  data.frames[0].skins.some((skin, i) => skin.length !== physics.skin[i].vertices.length * 3) ||
  !!data.frames[0].field !== !!physics.field ||
  (physics.field &&
    (data.frames[0].field.geom !== physics.field.geom ||
      data.frames[0].field.values.length !== physics.field.rows * physics.field.cols))
)
  throw new Error('录制数据与场景的物体、关节或形变结构不一致。');
if (!data.frames.some((frame) => frame.head && (!physics.grippers || frame.controllers.some(Boolean))))
  throw new Error('录制中没有有效的头显追踪或夹爪手柄数据。');
const trim = (option) => {
  const index = process.argv.indexOf(option);
  const value = index === -1 ? 0 : Number(process.argv[index + 1]);
  if (!Number.isFinite(value) || value < 0) throw new Error(`${option} 必须为非负秒数。`);
  return value;
};
const start = trim('--trim-start'),
  end = data.frames.at(-1).t - trim('--trim-end');
if (end <= start) throw new Error('裁剪后必须保留有效演示时长。');
if (start > 0 || end < data.frames.at(-1).t) {
  const sampler = createSampler(data);
  const boundary = (time) => {
    const frame = sampler.sample(time);
    return {
      t: time,
      poses: Array.from(frame.poses),
      qpos: Array.from(frame.qpos),
      skins: frame.skins.map((skin) => Array.from(skin)),
      field: frame.field ? { geom: frame.field.geom, values: Array.from(frame.field.values) } : null,
      status: structuredClone(frame.status),
      head: frame.head ? Array.from(frame.head) : null,
      controllers: frame.controllers.map((pose) => (pose ? Array.from(pose) : null)),
      origin: frame.origin,
    };
  };
  data.frames = [
    boundary(start),
    ...data.frames.filter((frame) => frame.t > start && frame.t < end),
    boundary(end),
  ];
  for (const frame of data.frames) frame.t -= start;
  validateRecording(data, spec);
}
const wristCameras = await demoCameraMounts(physicsModel, physics);
const target = join(folder, 'teleop');
await mkdir(target, { recursive: true });
const info = {
  file: 'scene/teleop/demo.mbxr',
  model: data.model,
  duration: data.frames.at(-1).t,
  wristCameras,
  modelVersion: version,
};
await writeFile(join(target, 'demo.mbxr'), gzipSync(serializeRecording(data), { level: 9 }));
await writeFile(join(target, 'demo.json'), JSON.stringify(info, null, 2) + '\n');
config.demo = 'scene/teleop/demo.json';
await writeFile(join(folder, 'playground.json'), JSON.stringify(config, null, 2) + '\n');
console.log(
  `已整合 ${data.scene}：${data.frames.length} 帧，${data.frames.at(-1).t.toFixed(1)} 秒。重新加载开发服务器后显示入口。`,
);
