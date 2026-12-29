import { checkMesh, localMesh, silhouette } from './mesh.js';
import { Downloads } from '../scenes/downloads.js';

const meshes = new Map(),
  trackers = new Map();
let module;
async function tracker(mesh) {
  if (trackers.has(mesh)) return trackers.get(mesh);
  if (!module) {
    const [bytes] = await new Downloads(() => {}).load(['vision/cad-pose/lite_cad_pose.wasm']);
    module = await WebAssembly.compile(bytes);
  }
  const { exports: e } = await WebAssembly.instantiate(module);
  const { vertices, triangles } = mesh;
  const vp = e.vertices(vertices.length / 3),
    tp = e.triangles(triangles.length / 3);
  new Float32Array(e.memory.buffer, vp, vertices.length).set(vertices);
  new Uint32Array(e.memory.buffer, tp, triangles.length).set(triangles);
  e.prepare();
  return e;
}

async function process({ op, id, text, spec, width, height, frame, params, vertices, triangles }) {
  if (op === 'clear') {
    trackers.clear();
    meshes.clear();
    return;
  }
  if (op === 'preview') {
    const { vertices, triangles } = meshes.get(id);
    return { vertices, triangles };
  }
  if (op === 'prepare') {
    const mesh = await localMesh(text, spec);
    checkMesh(mesh);
    trackers.delete(meshes.get(id));
    meshes.set(id, mesh);
    return {
      id,
      description: spec.description,
      symmetry: mesh.symmetry,
      size: mesh.size,
      bounds: mesh.bounds,
    };
  }
  if (
    ![width, height].every((n) => Number.isInteger(n) && n >= 8 && n <= 4096) ||
    width * height > 8388608 ||
    !Array.isArray(params) ||
    !params.every(Number.isFinite)
  )
    throw Error('Invalid frame');
  if (op === 'segment') {
    const { segment } = await import('./segment.js');
    return segment(frame, width, height, params);
  }
  const mesh = vertices ? { vertices, triangles } : meshes.get(id);
  if (!mesh) throw Error('Model unavailable');
  if (vertices) checkMesh(mesh);
  if (op === 'estimate') {
    const { estimate } = await import('./estimate.js');
    return estimate(mesh, frame, width, height, params);
  }
  if (params.length !== 10 || params[0] <= 0 || params[5] <= 0) throw Error('Invalid camera or seed');
  if (op === 'outline') return silhouette(mesh, width, height, params);
  if (!(frame instanceof Uint8Array) || frame.length !== width * height)
    throw Error('Invalid grayscale image');
  const e = await tracker(mesh);
  const pointer = e.image(width, height);
  new Uint8Array(e.memory.buffer, pointer, frame.length).set(frame);
  const status = e.refine(...params);
  if (!vertices) {
    trackers.delete(mesh);
    trackers.set(mesh, e);
    let bytes = 0;
    for (const [key, value] of [...trackers].reverse()) {
      bytes += value.memory.buffer.byteLength;
      if (key !== mesh && bytes > 128 * 1024 * 1024) trackers.delete(key);
    }
  }
  if (status < 0) throw Error('CAD refinement failed');
  return [...new Float32Array(e.memory.buffer, e.result(), 9), !!status];
}

let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  queue = queue.then(async () => {
    const { key } = data;
    try {
      const result = await process(data);
      if (key) self.postMessage({ key, result }, result instanceof Uint8Array ? [result.buffer] : []);
    } catch (error) {
      self.postMessage({ key, error: error.message });
    }
  });
};
