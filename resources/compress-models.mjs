import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { MeshoptEncoder } from 'meshoptimizer/encoder';
import { MeshoptDecoder } from 'meshoptimizer/decoder';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../public');
const extension = 'EXT_meshopt_compression';
const hash = (bytes, length = 24) => createHash('sha256').update(bytes).digest('hex').slice(0, length);
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const versions = new Map(), previous = new Set();
let before = 0, after = 0, views = 0;
const encodedBuffers = new Map();
for (const name of readdirSync(join(root, 'scenes'))) {
  const folder = join(root, 'scenes', name), path = join(folder, 'scene.gltf');
  if (!existsSync(path)) continue;
  const original = readFileSync(path), gltf = JSON.parse(original);
  if (gltf.extensionsRequired?.includes(extension)) continue;
  const buffers = gltf.buffers.map((buffer) => readFileSync(resolve(folder, buffer.uri)));
  gltf.buffers.forEach((buffer) => previous.add(resolve(folder, buffer.uri)));
  const outputs = buffers.map(() => []), offsets = buffers.map(() => 0);
  let fallbackSize = 0;
  for (let i = 0; i < gltf.bufferViews.length; i++) {
    const view = gltf.bufferViews[i];
    const accessors = gltf.accessors.filter((accessor) => accessor.bufferView === i);
    const index = view.target === 34963;
    const stride = view.byteStride || (index ? { 5123: 2, 5125: 4 }[accessors[0]?.componentType] : { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[accessors[0]?.type] * { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[accessors[0]?.componentType]);
    const mode = index ? 'INDICES' : 'ATTRIBUTES', count = view.byteLength / stride;
    if (!Number.isInteger(count) || !stride || (!index && stride % 4)) throw new Error(`无法无损编码 ${name} bufferView ${i}`);
    const source = buffers[view.buffer].subarray(view.byteOffset || 0, (view.byteOffset || 0) + view.byteLength);
    const encoded = MeshoptEncoder.encodeGltfBuffer(source, count, stride, mode, 0);
    const decoded = new Uint8Array(source.length);
    MeshoptDecoder.decodeGltfBuffer(decoded, count, stride, encoded, mode);
    if (!Buffer.from(decoded).equals(source)) throw new Error(`无损校验失败 ${name} bufferView ${i}`);
    const padding = Buffer.alloc(-offsets[view.buffer] & 3);
    outputs[view.buffer].push(padding, encoded);
    offsets[view.buffer] += padding.length;
    view.extensions = { ...view.extensions, [extension]: { buffer: view.buffer, byteOffset: offsets[view.buffer], byteLength: encoded.length, byteStride: stride, count, mode } };
    offsets[view.buffer] += encoded.length;
    view.buffer = buffers.length;
    fallbackSize = (fallbackSize + 3) & ~3;
    view.byteOffset = fallbackSize;
    fallbackSize += view.byteLength;
    views++;
  }
  gltf.buffers = outputs.map((parts, i) => {
    const bytes = Buffer.concat(parts), file = `${hash(bytes)}.bin`;
    const output = join(root, 'models', file);
    if (!encodedBuffers.has(output)) { encodedBuffers.set(output, bytes.length); before += buffers[i].length; after += bytes.length; writeFileSync(output, bytes); }
    return { uri: `../../models/${file}`, byteLength: bytes.length };
  });
  gltf.buffers.push({ byteLength: fallbackSize, extensions: { [extension]: { fallback: true } } });
  gltf.extensionsUsed = [...new Set([...(gltf.extensionsUsed || []), extension])];
  gltf.extensionsRequired = [...new Set([...(gltf.extensionsRequired || []), extension])];
  const packed = JSON.stringify(gltf);
  versions.set(name, [hash(original, 16), hash(packed, 16)]);
  writeFileSync(path, packed);
  const configPath = join(folder, 'scene.json'), config = JSON.parse(readFileSync(configPath));
  config.resources = [`scenes/${name}/scene.gltf`, ...gltf.buffers.filter((buffer) => buffer.uri).map((buffer) => `models/${buffer.uri.split('/').at(-1)}`), ...(gltf.images || []).map((item) => resolve(folder, item.uri).slice(root.length + 1))];
  config.resources = [...new Set(config.resources)];
  writeFileSync(configPath, JSON.stringify(config) + '\n');
}
for (const name of readdirSync(join(root, 'scenes'))) {
  const path = join(root, 'scenes', name, 'xr-demo.mbxr');
  if (!existsSync(path)) continue;
  const data = JSON.parse(gunzipSync(readFileSync(path)));
  const version = versions.get(data.model);
  if (!version || data.modelVersion !== version[0]) continue;
  data.modelVersion = version[1];
  writeFileSync(path, gzipSync(JSON.stringify(data), { level: 9 }));
}
const referenced = new Set();
for (const name of readdirSync(join(root, 'scenes'))) {
  const folder = join(root, 'scenes', name), path = join(folder, 'scene.gltf');
  if (existsSync(path)) for (const buffer of JSON.parse(readFileSync(path)).buffers) if (buffer.uri) referenced.add(resolve(folder, buffer.uri));
}
for (const path of previous) if (!referenced.has(path)) unlinkSync(path);
console.log(`无损网格编码：${views} 个数据块，${(before / 1e6).toFixed(2)} → ${(after / 1e6).toFixed(2)} MB；顶点/索引逐字节校验通过。`);
