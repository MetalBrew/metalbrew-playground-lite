import { part, triangleOBJ } from './obj.js';

async function meshOBJ(path, bytes) {
  if (/\.stl$/i.test(path)) {
    const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
    return triangleOBJ([part(new STLLoader().parse(bytes.slice().buffer))]);
  }
  let root;
  if (/\.obj$/i.test(path)) {
    const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
    root = new OBJLoader().parse(new TextDecoder().decode(bytes));
  } else {
    const { embeddedGLB } = await import('./glb.js');
    root = await embeddedGLB(bytes);
  }
  root.updateMatrixWorld(true);
  const parts = [];
  root.traverse((node) => {
    if (!node.isMesh) return;
    if (node.isSkinnedMesh || node.isInstancedMesh) throw Error('Expected a static mesh');
    parts.push(part(node.geometry, node.matrixWorld));
  });
  return triangleOBJ(parts);
}

self.onmessage = async ({ data: { path, bytes, compress } }) => {
  if (compress) {
    try {
      const { strToU8, gzipSync } = await import('fflate');
      const packed = gzipSync(strToU8(bytes), { filename: compress, mtime: 0 });
      self.postMessage(packed, [packed.buffer]);
    } catch (error) {
      self.postMessage({ error: error.message });
    }
    return;
  }
  try {
    self.postMessage(await meshOBJ(path, bytes));
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
