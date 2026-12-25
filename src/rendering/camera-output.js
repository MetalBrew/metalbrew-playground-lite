import { WebGLRenderTarget } from 'three';
import { performanceMode } from '../ui/performance-mode.js';
import { createAmbientOcclusion, emissionLayer } from './render-state.js';

export function createCameraOutput({ renderer, scene }, camera, width, height, samples = 0) {
  // Three's WebGL renderer applies canvas tone mapping, fog and output encoding
  // directly only for display targets. Store the already encoded bytes in RGBA8.
  const output = new WebGLRenderTarget(width, height, {
    colorSpace: renderer.outputColorSpace,
    internalFormat: 'RGBA8',
    samples,
  });
  output.isXRRenderTarget = true;
  const revision = { scene: 0, camera: 0, overlays: 1 << emissionLayer };
  let occlusion;
  return {
    render() {
      renderer.setRenderTarget(output);
      if (performanceMode) {
        occlusion?.dispose();
        occlusion = null;
        renderer.render(scene, camera);
      } else {
        if (!occlusion) {
          occlusion = createAmbientOcclusion(renderer, scene, camera);
          occlusion.resize(width, height);
        }
        revision.camera++;
        occlusion.render(revision);
      }
      return output;
    },
    dispose() {
      output.dispose();
      occlusion?.dispose();
    },
  };
}
