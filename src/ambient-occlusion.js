import { Box3, CustomBlending, DepthFormat, DstColorFactor, OneFactor, RedFormat, ShaderMaterial, UnsignedByteType, UnsignedIntType, Vector2, ZeroFactor } from 'three';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { postOcclusionMask } from './render-state.js';

export function createAmbientOcclusion(renderer, scene, camera) {
  const pass = new GTAOPass(scene, camera, 1, 1, undefined,
    { radius: 0.11, thickness: 0.12, distanceExponent: 1.5, distanceFallOff: 0.75, scale: 1, samples: 12, screenSpaceRadius: false },
    { radius: 5, samples: 8, depthPhi: 0.5, normalPhi: 4 });
  pass.output = GTAOPass.OUTPUT.Off;
  pass.normalRenderTarget.texture.type = UnsignedByteType;
  pass.gtaoRenderTarget.texture.format = RedFormat;
  pass.gtaoRenderTarget.texture.type = UnsignedByteType;
  pass.pdRenderTarget.texture.format = RedFormat;
  pass.pdRenderTarget.texture.type = UnsignedByteType;
  pass.pdMaterial.defines.SAMPLE_LUMINANCE = 'a.r';
  pass.normalRenderTarget.depthTexture.format = DepthFormat;
  pass.normalRenderTarget.depthTexture.type = UnsignedIntType;
  const material = new ShaderMaterial({
    uniforms: { map: { value: pass.gtaoMap }, depthMap: { value: pass.depthTexture }, strength: { value: 0.32 }, cameraNear: { value: camera.near }, cameraFar: { value: camera.far }, fogDensity: { value: scene.fog?.density || 0 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      #include <packing>
      uniform sampler2D map;
      uniform sampler2D depthMap;
      uniform float strength;
      uniform float cameraNear;
      uniform float cameraFar;
      uniform float fogDensity;
      varying vec2 vUv;
      void main() {
        float depth = texture2D(depthMap, vUv).r;
        float viewDepth = -perspectiveDepthToViewZ(depth, cameraNear, cameraFar);
        float visibility = exp(-fogDensity * fogDensity * viewDepth * viewDepth);
        float ao = mix(1.0, texture2D(map, vUv).r, strength * visibility);
        gl_FragColor = vec4(vec3(ao), 1.0);
      }
    `,
    transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    blending: CustomBlending, blendSrc: DstColorFactor, blendDst: ZeroFactor,
    blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor,
  });
  const quad = new FullScreenQuad(material);
  const size = new Vector2();
  const bounds = new Box3();
  let width = 0, height = 0, dirty = true, sceneRevision = -1, viewRevision = -1;
  return {
    resize(targetWidth, targetHeight) {
      renderer.getDrawingBufferSize(size);
      const nextWidth = Math.max(1, targetWidth ?? size.x), nextHeight = Math.max(1, targetHeight ?? size.y);
      if (width === nextWidth && height === nextHeight) return;
      width = nextWidth; height = nextHeight;
      pass.setSize(width, height);
      dirty = true;
    },
    render(revision, model) {
      const target = renderer.getRenderTarget(), layers = camera.layers.mask, autoClear = renderer.autoClear;
      const background = scene.background;
      let shadowUpdate = renderer.shadowMap.needsUpdate;
      material.uniforms.cameraNear.value = camera.near;
      material.uniforms.cameraFar.value = camera.far;
      material.uniforms.fogDensity.value = scene.fog?.density || 0;
      const hidden = [];
      dirty ||= revision.scene !== sceneRevision || revision.camera !== viewRevision;
      if (revision.scene !== sceneRevision) pass.setSceneClipBox(bounds.setFromObject(model).expandByScalar(0.22));
      sceneRevision = revision.scene; viewRevision = revision.camera;
      try {
        camera.layers.mask = layers & ~postOcclusionMask;
        renderer.render(scene, camera);
        shadowUpdate = renderer.shadowMap.needsUpdate;
        renderer.shadowMap.needsUpdate = false;
        if (dirty) {
          scene.traverseVisible((object) => {
            if (object.isMesh && object.layers.test(camera.layers) && (object.isReflector || [].concat(object.material).some((item) => item?.transparent))) {
              hidden.push(object); object.visible = false;
            }
          });
          try { pass.render(renderer, null, null); }
          finally { hidden.forEach((object) => { object.visible = true; }); }
          dirty = false;
        }
        renderer.setRenderTarget(target);
        renderer.autoClear = false;
        quad.render(renderer);
        const overlays = layers & revision.overlays;
        if (overlays) {
          camera.layers.mask = overlays;
          scene.background = null;
          renderer.render(scene, camera);
        }
      } finally {
        scene.background = background;
        camera.layers.mask = layers;
        renderer.autoClear = autoClear;
        renderer.shadowMap.needsUpdate = shadowUpdate;
        renderer.setRenderTarget(target);
      }
    },
    setTheme(theme) { material.uniforms.strength.value = theme === 'light' ? 0.32 : 0.3; },
    dispose() { pass.dispose(); pass.gtaoMaterial.dispose(); pass.blendMaterial.dispose(); material.dispose(); quad.dispose(); },
  };
}
