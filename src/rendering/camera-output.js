import { CubeCamera, HalfFloatType, ShaderMaterial, WebGLCubeRenderTarget, WebGLRenderTarget } from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { performanceMode } from '../ui/performance-mode.js';
import { createAmbientOcclusion, emissionLayer } from './render-state.js';

export function createCameraOutput({ renderer, scene }, camera, width, height, samples = 0) {
  const output = new WebGLRenderTarget(width, height, {
    colorSpace: renderer.outputColorSpace,
    internalFormat: 'RGBA8',
    samples,
  });
  output.isXRRenderTarget = true;
  const revision = { scene: 0, camera: 0, overlays: 1 << emissionLayer };
  let occlusion, cube, quad;
  function renderFisheye(angle) {
    if (!cube) {
      const target = new WebGLCubeRenderTarget(Math.ceil(width * 2 / angle), { type: HalfFloatType });
      cube = new CubeCamera(camera.near, camera.far, target);
      cube.coordinateSystem = renderer.coordinateSystem;
      cube.updateCoordinateSystem();
      quad = new FullScreenQuad(new ShaderMaterial({
        uniforms: { image: { value: target.texture }, angle: { value: angle } },
        vertexShader: `varying vec2 point;
          void main() { point = (uv - .5) * vec2(1., ${height / width}); gl_Position = vec4(position.xy, 0., 1.); }`,
        fragmentShader: `varying vec2 point;
          uniform samplerCube image;
          uniform float angle;
          void main() {
            float r = length(point);
            float theta = angle * r;
            vec3 ray = vec3(point * sin(theta) / max(r, 1e-7), -cos(theta));
            gl_FragColor = r > .5 ? vec4(0., 0., 0., 1.) : textureCube(image, ray);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
        depthTest: false,
        depthWrite: false,
      }));
    }
    cube.position.copy(camera.position);
    cube.quaternion.copy(camera.quaternion);
    cube.layers.mask = camera.layers.mask;
    cube.update(renderer, scene);
    quad.material.uniforms.angle.value = angle;
    renderer.setRenderTarget(output);
    quad.render(renderer);
    return output;
  }
  return {
    render(fisheye, live = false) {
      if (fisheye) return renderFisheye(fisheye);
      renderer.setRenderTarget(output);
      if (live || performanceMode) {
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
      cube?.renderTarget.dispose();
      quad?.material.dispose();
      quad?.dispose();
      occlusion?.dispose();
    },
  };
}
