import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { MeshoptEncoder } from 'meshoptimizer/encoder';
import { MeshoptDecoder } from 'meshoptimizer/decoder';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../public');
const extension = 'EXT_meshopt_compression';
const hash = (bytes, length = 24) => createHash('sha256').update(bytes).digest('hex').slice(0, length);
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const versions = new Map(),
  previous = new Set();
let before = 0,
  after = 0,
  views = 0;
const encodedBuffers = new Map();
const sceneRoot = join(root, '../src/scenes');
const assetPath = (key) =>
  key.startsWith('scenes/')
    ? join(sceneRoot, key.split('/')[1], 'runtime', ...key.split('/').slice(2))
    : join(root, key);
const assetKey = (name, uri) => relative(root, resolve(root, 'scenes', name, uri)).replaceAll(sep, '/');
const files = readdirSync(sceneRoot, { recursive: true }).map((file) => file.replaceAll(sep, '/'));
const models = files.filter((file) => file.includes('/runtime/') && file.endsWith('/scene.gltf'));
for (const file of models) {
  const name = dirname(file).replace('/runtime', ''),
    path = join(sceneRoot, file),
    folder = join(root, 'scenes', name);
  const original = readFileSync(path),
    gltf = JSON.parse(original);
  if (gltf.extensionsRequired?.includes(extension)) continue;
  const buffers = gltf.buffers.map((buffer) => readFileSync(assetPath(assetKey(name, buffer.uri))));
  gltf.buffers.forEach((buffer) => previous.add(assetPath(assetKey(name, buffer.uri))));
  const outputs = buffers.map(() => []),
    offsets = buffers.map(() => 0);
  let fallbackSize = 0;
  for (let i = 0; i < gltf.bufferViews.length; i++) {
    const view = gltf.bufferViews[i];
    const accessors = gltf.accessors.filter((accessor) => accessor.bufferView === i);
    const index = view.target === 34963;
    const stride =
      view.byteStride ||
      (index
        ? { 5123: 2, 5125: 4 }[accessors[0]?.componentType]
        : { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[accessors[0]?.type] *
          { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[accessors[0]?.componentType]);
    const mode = index ? 'INDICES' : 'ATTRIBUTES',
      count = view.byteLength / stride;
    if (!Number.isInteger(count) || !stride || (!index && stride % 4))
      throw new Error(`无法无损编码 ${name} bufferView ${i}`);
    const source = buffers[view.buffer].subarray(
      view.byteOffset || 0,
      (view.byteOffset || 0) + view.byteLength,
    );
    const encoded = MeshoptEncoder.encodeGltfBuffer(source, count, stride, mode, 0);
    const decoded = new Uint8Array(source.length);
    MeshoptDecoder.decodeGltfBuffer(decoded, count, stride, encoded, mode);
    if (!Buffer.from(decoded).equals(source)) throw new Error(`无损校验失败 ${name} bufferView ${i}`);
    const padding = Buffer.alloc(-offsets[view.buffer] & 3);
    outputs[view.buffer].push(padding, encoded);
    offsets[view.buffer] += padding.length;
    view.extensions = {
      ...view.extensions,
      [extension]: {
        buffer: view.buffer,
        byteOffset: offsets[view.buffer],
        byteLength: encoded.length,
        byteStride: stride,
        count,
        mode,
      },
    };
    offsets[view.buffer] += encoded.length;
    view.buffer = buffers.length;
    fallbackSize = (fallbackSize + 3) & ~3;
    view.byteOffset = fallbackSize;
    fallbackSize += view.byteLength;
    views++;
  }
  gltf.buffers = outputs.map((parts, i) => {
    const bytes = Buffer.concat(parts),
      file = `${hash(bytes)}.bin`;
    const output = join(root, 'models', file);
    if (!encodedBuffers.has(output)) {
      encodedBuffers.set(output, bytes.length);
      before += buffers[i].length;
      after += bytes.length;
      writeFileSync(output, bytes);
    }
    return { uri: relative(folder, output).replaceAll(sep, '/'), byteLength: bytes.length };
  });
  gltf.buffers.push({ byteLength: fallbackSize, extensions: { [extension]: { fallback: true } } });
  gltf.extensionsUsed = [...new Set([...(gltf.extensionsUsed || []), extension])];
  gltf.extensionsRequired = [...new Set([...(gltf.extensionsRequired || []), extension])];
  const packed = JSON.stringify(gltf);
  versions.set(name, [hash(original, 16), hash(packed, 16)]);
  writeFileSync(path, packed);
  const configPath = join(dirname(path), 'scene.json'),
    config = JSON.parse(readFileSync(configPath));
  const dependencies = [...gltf.buffers, ...(gltf.images || [])].filter(({ uri }) => uri);
  config.resources = [
    `scenes/${name}/scene.gltf`,
    ...dependencies.map(({ uri }) => relative(root, resolve(folder, uri)).replaceAll(sep, '/')),
  ];
  config.resources = [...new Set(config.resources)];
  writeFileSync(configPath, JSON.stringify(config) + '\n');
}
if (versions.has('shared/tabletop/hand'))
  execFileSync('python3', [join(root, '../resources/notebook/robot_assets.py')]);
const shared = new Set(JSON.parse(readFileSync(join(root, '../src/notebook/robot-assets.json'))));
const referenced = new Set();
let packedSize = 0,
  fragments = 0;
const workcells = new Set(
  files
    .filter((file) => /^[^/]+\/playground\.json$/.test(file))
    .map((file) => JSON.parse(readFileSync(join(sceneRoot, file))))
    .filter((config) => config.mode === 'workcell')
    .map((config) => config.model),
);
const groups = Map.groupBy(models.sort(), (file) =>
  dirname(file)
    .replace('/runtime', '')
    .replace(/\/hand$/, ''),
);
for (const [id, files] of groups) {
  if (id.startsWith('shared/') && !workcells.has(id)) {
    for (const file of files) {
      const doc = JSON.parse(readFileSync(join(sceneRoot, file)));
      const name = dirname(file).replace('/runtime', '');
      for (const { uri } of [...doc.buffers, ...(doc.images ?? [])]) {
        if (uri) referenced.add(assetPath(assetKey(name, uri)));
      }
    }
    continue;
  }
  const sources = new Map(),
    chunks = [],
    offsets = new Map(),
    entries = [];
  let length = 0;
  for (const file of files) {
    const path = join(sceneRoot, file),
      name = dirname(file).replace('/runtime', '');
    const original = readFileSync(path),
      doc = JSON.parse(original);
    const local = (key) => !key.startsWith('models/') || !shared.has(key.slice(7));
    const uri = (key) => relative(join(root, 'scenes', name), join(root, key)).replaceAll(sep, '/');
    const buffers = [],
      remap = new Map(),
      privateData = new Map();
    for (const [i, part] of doc.buffers.entries()) {
      const key = part.uri && assetKey(name, part.uri);
      if (!key || !local(key)) {
        remap.set(i, buffers.length);
        buffers.push(part);
        if (key) referenced.add(assetPath(key));
        continue;
      }
      const source = assetPath(key);
      if (!sources.has(source)) sources.set(source, readFileSync(source));
      previous.add(source);
      privateData.set(i, sources.get(source));
    }
    let localBuffer;
    const indices = new Set(
      doc.meshes.flatMap((mesh) => mesh.primitives.map((p) => doc.accessors[p.indices]?.bufferView)),
    );
    for (const [i, view] of doc.bufferViews.entries()) {
      view.buffer = remap.get(view.buffer);
      const block = view.extensions[extension],
        data = privateData.get(block.buffer);
      if (!data) {
        block.buffer = remap.get(block.buffer);
        continue;
      }
      localBuffer ??= { uri: uri('scenes/' + id + '/meshes/geometry.bin'), byteLength: 0 };
      let bytes = data.subarray(block.byteOffset, block.byteOffset + block.byteLength);
      if (bytes.length !== block.byteLength) throw Error('Incomplete mesh: ' + file);
      if (indices.has(i) && block.mode === 'ATTRIBUTES') {
        const raw = new Uint8Array(view.byteLength),
          decoded = new Uint8Array(view.byteLength);
        const { count, byteStride } = block;
        MeshoptDecoder.decodeGltfBuffer(raw, count, byteStride, bytes, block.mode);
        const packed = MeshoptEncoder.encodeGltfBuffer(raw, count, byteStride, 'INDICES', 0);
        MeshoptDecoder.decodeGltfBuffer(decoded, count, byteStride, packed, 'INDICES');
        if (!Buffer.from(raw).equals(decoded)) throw Error('Index mismatch: ' + file);
        if (packed.length < bytes.length) {
          bytes = packed;
          block.mode = 'INDICES';
        }
      }
      const digest = hash(bytes);
      if (!offsets.has(digest)) {
        const padding = Buffer.alloc(-length & 3);
        chunks.push(padding, bytes);
        offsets.set(digest, length + padding.length);
        length += padding.length + bytes.length;
      }
      Object.assign(block, {
        buffer: buffers.length,
        byteOffset: offsets.get(digest),
        byteLength: bytes.length,
      });
    }
    if (localBuffer) buffers.push(localBuffer);
    doc.buffers = buffers;
    for (const image of doc.images ?? []) {
      const key = assetKey(name, image.uri);
      if (key.startsWith('models/') && local(key)) {
        const target = 'scenes/' + id + '/textures/' + key.slice(7);
        mkdirSync(dirname(assetPath(target)), { recursive: true });
        writeFileSync(assetPath(target), readFileSync(assetPath(key)));
        previous.add(assetPath(key));
        image.uri = uri(target);
      } else referenced.add(assetPath(key));
    }
    entries.push({ doc, name, path, original, localBuffer });
  }
  fragments += sources.size;
  packedSize += length;
  if (length) {
    const target = assetPath('scenes/' + id + '/meshes/geometry.bin');
    mkdirSync(dirname(target), { recursive: true });
    const packed = Buffer.concat(chunks);
    if (!sources.get(target)?.equals(packed)) writeFileSync(target, packed);
    referenced.add(target);
  }
  for (const { doc, name, path, original, localBuffer } of entries) {
    if (localBuffer) localBuffer.byteLength = length;
    const packed = JSON.stringify(doc);
    if (original.equals(Buffer.from(packed))) continue;
    versions.set(name, [versions.get(name)?.[0] ?? hash(original, 16), hash(packed, 16)]);
    writeFileSync(path, packed);
    const configPath = join(dirname(path), 'scene.json'),
      config = JSON.parse(readFileSync(configPath));
    const parts = [...doc.buffers, ...(doc.images ?? [])].filter((part) => part.uri);
    config.resources = [
      ...new Set(['scenes/' + name + '/scene.gltf', ...parts.map((part) => assetKey(name, part.uri))]),
    ];
    writeFileSync(configPath, JSON.stringify(config) + '\n');
  }
}
for (const file of files.filter((file) => file.endsWith('/teleop/demo.json'))) {
  const path = join(sceneRoot, file),
    info = JSON.parse(readFileSync(path));
  const version = versions.get(info.model);
  if (!version || info.modelVersion !== version[0]) continue;
  const recording = join(dirname(path), 'demo.mbxr');
  const data = gunzipSync(readFileSync(recording)).toString();
  const field = '"modelVersion":"' + version[0] + '"';
  if (!data.includes(field)) throw Error('Model version mismatch: ' + file);
  writeFileSync(
    recording,
    gzipSync(data.replace(field, '"modelVersion":"' + version[1] + '"'), { level: 9 }),
  );
  info.modelVersion = version[1];
  writeFileSync(path, JSON.stringify(info, null, 2) + '\n');
}
for (const path of previous) if (!referenced.has(path)) unlinkSync(path);
console.log(`场景私有网格：${fragments} 份输入，打包后 ${packedSize} 字节。`);
if (views)
  console.log(
    `无损网格编码：${views} 个数据块，${(before / 1e6).toFixed(2)} → ${(after / 1e6).toFixed(2)} MB；顶点/索引逐字节校验通过。`,
  );
