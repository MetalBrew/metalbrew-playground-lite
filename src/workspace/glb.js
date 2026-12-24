import { LoadingManager } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'meshoptimizer/decoder';

export async function embeddedGLB(bytes) {
  if (!(bytes instanceof Uint8Array) || String.fromCharCode(...bytes.slice(0, 4)) !== 'glTF')
    throw Error('Expected embedded GLB');
  const loading = new LoadingManager();
  loading.setURLModifier((url) => {
    if (!/^(blob:|data:)/.test(url)) throw Error('Embed GLB resources');
    return url;
  });
  const model = await new GLTFLoader(loading)
    .setMeshoptDecoder(MeshoptDecoder)
    .parseAsync(bytes.slice().buffer, '');
  return model.scene.rotateX(Math.PI / 2);
}
