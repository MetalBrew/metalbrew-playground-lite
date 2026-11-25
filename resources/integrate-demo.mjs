import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { createSampler, serializeRecording, validateRecording } from '../src/trajectory.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const file = process.argv[2];
if (!file) throw new Error('用法：npm run integrate:demo -- 录制文件.mbxr [--scene A06_tangram] [--trim-start 2] [--trim-end 2]');
const bytes = await readFile(resolve(file));
const data = validateRecording(JSON.parse(gunzipSync(bytes, { maxOutputLength: 1024 * 1048576 }).toString()));
const expected = process.argv.indexOf('--scene');
if (expected !== -1 && data.scene !== process.argv[expected + 1]) throw new Error('录制文件与指定场景不一致。');
const modelDir = join(root, 'public/scenes', data.model);
const assetVersion = (asset) => createHash('sha256').update(asset).digest('hex').slice(0, 16);
const model = await readFile(join(modelDir, 'scene.gltf'));
const version = assetVersion(model);
if (data.modelVersion !== version) throw new Error('模型版本已变化，请先重新导出场景并重新录制。');
const gltf = JSON.parse(model);
const bodies = Math.max(...gltf.nodes.map((node) => Number(/^body_(\d+)$/.exec(node.name)?.[1] || 0))) + 1;
const metadata = await readFile(join(modelDir, 'physics.json'));
const physics = JSON.parse(metadata);
if (data.scene === 'A07_shipping_label') {
  const { metadataVersion, physicsVersion } = data.sceneParameters;
  const model = await readFile(join(modelDir, 'physics.mjb'));
  if (metadataVersion !== assetVersion(metadata) || physicsVersion !== assetVersion(model)) throw new Error('制作快递标签的场景参数或物理模型版本已变化，请重新录制。');
}
if (physics.recording_qpos && data.frames[0].qpos.length === physics.recording_nq) {
  for (const frame of data.frames) frame.qpos = physics.recording_qpos.map((q) => frame.qpos[q]);
}
if (data.frames[0].poses.length !== bodies * 7 || data.frames[0].qpos.length !== physics.initial.qpos.length || data.frames[0].skins.length !== physics.skin.length || data.frames[0].skins.some((skin, i) => skin.length !== physics.skin[i].vertices.length * 3) || !!data.frames[0].field !== !!physics.field || physics.field && (data.frames[0].field.geom !== physics.field.geom || data.frames[0].field.values.length !== physics.field.rows * physics.field.cols)) throw new Error('录制数据与场景的物体、关节或形变结构不一致。');
if (!data.frames.some((frame) => frame.head && (!physics.grippers || frame.controllers.some(Boolean)))) throw new Error('录制中没有有效的头显追踪或夹爪手柄数据。');
const trim = (option) => {
  const index = process.argv.indexOf(option);
  const value = index === -1 ? 0 : Number(process.argv[index + 1]);
  if (!Number.isFinite(value) || value < 0) throw new Error(`${option} 必须为非负秒数。`);
  return value;
};
const start = trim('--trim-start'), end = data.frames.at(-1).t - trim('--trim-end');
if (end <= start) throw new Error('裁剪后必须保留有效演示时长。');
if (start > 0 || end < data.frames.at(-1).t) {
  const sampler = createSampler(data);
  const boundary = (time) => {
    const frame = sampler.sample(time);
    return {
      t: time, poses: Array.from(frame.poses), qpos: Array.from(frame.qpos),
      skins: frame.skins.map((skin) => Array.from(skin)),
      field: frame.field ? { geom: frame.field.geom, values: Array.from(frame.field.values) } : null,
      status: structuredClone(frame.status), head: frame.head ? Array.from(frame.head) : null,
      controllers: frame.controllers.map((pose) => pose ? Array.from(pose) : null), origin: frame.origin,
    };
  };
  data.frames = [boundary(start), ...data.frames.filter((frame) => frame.t > start && frame.t < end), boundary(end)];
  for (const frame of data.frames) frame.t -= start;
  validateRecording(data);
}
const recording = `scenes/${data.scene}/xr-demo.mbxr`;
await writeFile(join(root, 'public', recording), gzipSync(serializeRecording(data), { level: 9 }));
await writeFile(join(root, 'public/scenes', data.scene, 'demo.json'), JSON.stringify({ file: recording, title: 'XR 遥操演示', model: data.model, duration: data.frames.at(-1).t }) + '\n');
console.log(`已整合 ${data.scene}：${data.frames.length} 帧，${data.frames.at(-1).t.toFixed(1)} 秒。重新加载开发服务器后显示入口。`);
