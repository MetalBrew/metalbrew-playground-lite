import { geometryPool } from './geometry-pool.js';
import { equal, normalizePath } from './store.js';
import { cadCacheName, cadCacheSuffix, isCADCache } from '../../resources/workshop/archive.mjs';
import { readMesh, sourceStamp, maxMeshBytes } from './cad-cache.js';

const formats = {
  step: 'ReadStepFile',
  stp: 'ReadStepFile',
  iges: 'ReadIgesFile',
  igs: 'ReadIgesFile',
  brep: 'ReadBrepFile',
};
const extension = (path) => path.slice(path.lastIndexOf('.') + 1).toLowerCase();
export const isCAD = (path) => path.includes('.') && Object.hasOwn(formats, extension(path));
export const isGeometry = (path) => isCAD(path) || /\.(obj|stl|glb)$/i.test(path);
const encoder = new TextEncoder();
const run = geometryPool();

const asBytes = (value) => (typeof value === 'string' ? encoder.encode(value) : value);

async function convert(path, value, format, packed) {
  const bytes = asBytes(value);
  if (packed) {
    const saved = await readMesh(packed, sourceStamp(bytes));
    if (saved) return saved;
  }
  return run({ path, format, bytes });
}

const cache = new WeakMap();
export function geometrySource({ files, base }, path, bytes) {
  const source = files.get(path);
  const value = !bytes || equal(bytes, asBytes(source)) ? source : bytes;
  if (value == null || !isGeometry(path)) return Promise.reject(Error('Expected model file ' + path));
  const sidecar = path + cadCacheSuffix;
  const packed = isCADCache(sidecar, files.get(sidecar)) ? files.get(sidecar) : undefined;
  const owner = base ?? files;
  if (!cache.has(owner)) cache.set(owner, new Map());
  const map = cache.get(owner);
  const format = formats[extension(path)];
  const type = format ?? extension(path);
  const previous = map.get(path);
  if (previous?.value === value && previous.packed === packed) return previous.promise;
  let promise;
  for (const item of map.values()) {
    if (type === item.type && item.packed === packed && equal(item.value, value)) {
      promise = item.promise;
      break;
    }
  }
  promise ??= convert(path, value, format, packed);
  const entry = { type, value, packed, promise };
  map.set(path, entry);
  promise.catch(() => {
    if (map.get(path) === entry) map.delete(path);
  });
  return promise;
}

export async function precompileCAD(project, source, origin, signal) {
  if (!isCAD(normalizePath(source))) throw Error('Expected STEP, IGES or BREP');
  const path = source + cadCacheSuffix;
  const original = project.files.get(source),
    previous = project.files.get(path);
  if (project.occupied(path) && !isCADCache(path, previous)) throw Error('File exists: ' + path);
  const { text, ...info } = await geometrySource(project, source);
  const header = JSON.stringify({ ...info, stamp: sourceStamp(asBytes(original)) });
  const bytes = '# ' + header + '\n' + text;
  if (bytes.length > maxMeshBytes) throw Error('CAD mesh exceeds 128 MiB');
  const data = await run({ path, compress: cadCacheName, bytes });
  signal?.throwIfAborted();
  if (original !== project.files.get(source) || previous !== project.files.get(path))
    throw Error('Model changed: ' + source);
  project.write(path, data, origin);
  return { path, bytes: data.length, ...info };
}
