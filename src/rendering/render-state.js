import { Box3, CustomBlending, DepthFormat, DstColorFactor, Matrix4, OneFactor, RedFormat, ShaderMaterial, UnsignedByteType, UnsignedIntType, ZeroFactor } from 'three';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

export const overlayLayer = 1, emissionLayer = 3;
const postOcclusionMask = (1 << overlayLayer) | (1 << emissionLayer);

export function createRenderState(scene, camera) {
  const view = new Matrix4(), projection = new Matrix4(), objects = new Map();
  const revision = { scene: 0, camera: 0, overlays: 0 };
  let frame = 0, invalid = true;
  return {
    update() {
      scene.updateMatrixWorld();
      camera.updateMatrixWorld();
      let changed = invalid;
      invalid = false; frame++;
      if (!view.equals(camera.matrixWorld) || !projection.equals(camera.projectionMatrix)) revision.camera++;
      view.copy(camera.matrixWorld); projection.copy(camera.projectionMatrix);
      revision.overlays = 0;
      scene.traverseVisible((object) => {
        if (object.isMesh || object.isLine || object.isPoints || object.isSprite) revision.overlays |= object.layers.mask & postOcclusionMask;
        if (!object.isMesh || object.isReflector || !(object.layers.mask & 1)) return;
        let cached = objects.get(object);
        if (!cached) { cached = { matrix: new Matrix4() }; objects.set(object, cached); changed = true; }
        const geometry = object.geometry, position = geometry.attributes.position?.version, normal = geometry.attributes.normal?.version;
        const instances = object.instanceMatrix?.version;
        changed ||= cached.instances !== instances || cached.count !== object.count;
        cached.instances = instances;
        cached.count = object.count;
        const material = object.material;
        changed ||= !cached.matrix.equals(object.matrixWorld) || cached.geometry !== geometry || cached.index !== geometry.index || cached.position !== position || cached.normal !== normal || cached.material !== material || cached.materialVersion !== material.version || cached.castShadow !== object.castShadow;
        cached.geometry = geometry; cached.index = geometry.index; cached.position = position; cached.normal = normal; cached.frame = frame;
        cached.material = material; cached.materialVersion = material.version; cached.castShadow = object.castShadow;
        cached.matrix.copy(object.matrixWorld);
      });
      for (const [object, cached] of objects) if (cached.frame !== frame) { objects.delete(object); changed = true; }
      if (changed) revision.scene++;
      return revision;
    },
    invalidate() { invalid = true; },
    dispose() { objects.clear(); },
  };
}

function isTransparent(material) {
  return Array.isArray(material) ? material.some(isTransparent) : material.transparent;
}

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
  const bounds = new Box3();
  const hidden = [];
  let width = 0, height = 0, dirty = true, sceneRevision = -1, viewRevision = -1;
  return {
    resize(targetWidth, targetHeight) {
      const nextWidth = Math.max(1, targetWidth), nextHeight = Math.max(1, targetHeight);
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
            if (object.isMesh && object.layers.test(camera.layers) && (object.isReflector || isTransparent(object.material))) {
              hidden.push(object); object.visible = false;
            }
          });
          try { pass.render(renderer, null, null); }
          finally {
            for (const object of hidden) object.visible = true;
            hidden.length = 0;
          }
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
