import {
  CustomBlending,
  DepthTexture,
  DstColorFactor,
  Matrix4,
  MeshNormalMaterial,
  OneFactor,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
  ZeroFactor,
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

export const overlayLayer = 1,
  decorationLayer = 2,
  emissionLayer = 3;
const postOcclusionMask = (1 << overlayLayer) | (1 << decorationLayer) | (1 << emissionLayer);

export function createRenderState(scene, camera) {
  const view = new Matrix4(),
    projection = new Matrix4(),
    objects = new Map();
  const revision = { scene: 0, camera: 0, overlays: 0 };
  let frame = 0,
    invalid = true;
  return {
    update(overlaysOnly = false) {
      scene.updateMatrixWorld();
      camera.updateMatrixWorld();
      let changed = invalid;
      invalid = false;
      frame++;
      if (!view.equals(camera.matrixWorld) || !projection.equals(camera.projectionMatrix)) revision.camera++;
      view.copy(camera.matrixWorld);
      projection.copy(camera.projectionMatrix);
      revision.overlays = 0;
      scene.traverseVisible((object) => {
        if (object.isMesh || object.isLine || object.isPoints || object.isSprite)
          revision.overlays |= object.layers.mask & postOcclusionMask;
        if (overlaysOnly || !object.isMesh || object.isReflector || !(object.layers.mask & 1)) return;
        let cached = objects.get(object);
        if (!cached) {
          cached = { matrix: new Matrix4() };
          objects.set(object, cached);
          changed = true;
        }
        const geometry = object.geometry,
          position = geometry.attributes.position?.version,
          normal = geometry.attributes.normal?.version;
        const instances = object.instanceMatrix?.version;
        changed ||= cached.instances !== instances || cached.count !== object.count;
        cached.instances = instances;
        cached.count = object.count;
        const material = object.material;
        changed ||=
          !cached.matrix.equals(object.matrixWorld) ||
          cached.geometry !== geometry ||
          cached.index !== geometry.index ||
          cached.position !== position ||
          cached.normal !== normal ||
          cached.material !== material ||
          cached.materialVersion !== material.version ||
          cached.castShadow !== object.castShadow;
        cached.geometry = geometry;
        cached.index = geometry.index;
        cached.position = position;
        cached.normal = normal;
        cached.frame = frame;
        cached.material = material;
        cached.materialVersion = material.version;
        cached.castShadow = object.castShadow;
        cached.matrix.copy(object.matrixWorld);
      });
      if (overlaysOnly) objects.clear();
      for (const [object, cached] of objects)
        if (cached.frame !== frame) {
          objects.delete(object);
          changed = true;
        }
      if (changed) revision.scene++;
      return revision;
    },
    invalidate() {
      invalid = true;
    },
    dispose() {
      objects.clear();
    },
  };
}

function isTransparent(material) {
  return Array.isArray(material) ? material.some(isTransparent) : material.transparent;
}

export function createAmbientOcclusion(renderer, scene, camera) {
  const normals = new MeshNormalMaterial();
  const surface = new WebGLRenderTarget(1, 1, { depthTexture: new DepthTexture(1, 1) });
  const scale = new Vector2();
  const material = new ShaderMaterial({
    uniforms: {
      map: { value: surface.texture },
      depthMap: { value: surface.depthTexture },
      scale: { value: scale },
      strength: { value: 0.32 },
      cameraNear: { value: camera.near },
      cameraFar: { value: camera.far },
      fogDensity: { value: scene.fog?.density || 0 },
    },
    vertexShader:
      'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      #include <packing>
      uniform sampler2D map;
      uniform sampler2D depthMap;
      uniform float strength;
      uniform float cameraNear;
      uniform float cameraFar;
      uniform float fogDensity;
      varying vec2 vUv;
      uniform vec2 scale;
      vec3 positionAt(vec2 uv) {
        float z = perspectiveDepthToViewZ(texture2D(depthMap, uv).r, cameraNear, cameraFar);
        return vec3((0.5 - uv) * z / scale, z);
      }
      void main() {
        vec3 point = positionAt(vUv);
        vec3 normal = unpackRGBToNormal(texture2D(map, vUv).rgb);
        float occlusion = 0.0;
        vec2 direction = vec2(1.0, 0.0);
        for (int i = 0; i < 12; i++) {
          float radius = (float(i) + 1.0) / 12.0;
          vec2 uv = vUv - direction * scale * (0.11 * radius * radius / point.z);
          vec3 delta = positionAt(uv) - point;
          float distance = max(length(delta), 0.0001);
          occlusion += max(dot(normal, delta) / distance - 0.04, 0.0) * (1.0 - smoothstep(0.0, 0.11, distance));
          direction = mat2(-0.73737, 0.67549, -0.67549, -0.73737) * direction;
        }
        float visibility = exp(-fogDensity * fogDensity * point.z * point.z);
        float ao = 1.0 - strength * visibility * occlusion / 6.0;
        gl_FragColor = vec4(vec3(ao), 1.0);
      }
    `,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    blending: CustomBlending,
    blendSrc: DstColorFactor,
    blendDst: ZeroFactor,
    blendSrcAlpha: ZeroFactor,
    blendDstAlpha: OneFactor,
  });
  const quad = new FullScreenQuad(material);
  const hidden = [];
  let width = 0,
    height = 0,
    dirty = true,
    sceneRevision = -1,
    viewRevision = -1;
  return {
    resize(targetWidth, targetHeight) {
      const nextWidth = Math.max(1, targetWidth),
        nextHeight = Math.max(1, targetHeight);
      if (width === nextWidth && height === nextHeight) return;
      width = nextWidth;
      height = nextHeight;
      surface.setSize(width, height);
      dirty = true;
    },
    render(revision) {
      const target = renderer.getRenderTarget(),
        layers = camera.layers.mask,
        autoClear = renderer.autoClear;
      const background = scene.background;
      let shadowUpdate = renderer.shadowMap.needsUpdate;
      material.uniforms.cameraNear.value = camera.near;
      material.uniforms.cameraFar.value = camera.far;
      material.uniforms.fogDensity.value = scene.fog?.density || 0;
      dirty ||= revision.scene !== sceneRevision || revision.camera !== viewRevision;
      scale.set(camera.projectionMatrix.elements[0] * 0.5, camera.projectionMatrix.elements[5] * 0.5);
      sceneRevision = revision.scene;
      viewRevision = revision.camera;
      try {
        camera.layers.mask = layers & ~postOcclusionMask;
        renderer.render(scene, camera);
        shadowUpdate = renderer.shadowMap.needsUpdate;
        renderer.shadowMap.needsUpdate = false;
        if (dirty) {
          scene.traverseVisible((object) => {
            if (
              object.isMesh &&
              object.layers.test(camera.layers) &&
              (object.isReflector || isTransparent(object.material))
            ) {
              hidden.push(object);
              object.visible = false;
            }
          });
          const override = scene.overrideMaterial;
          try {
            scene.overrideMaterial = normals;
            scene.background = null;
            renderer.setRenderTarget(surface);
            renderer.autoClear = true;
            renderer.render(scene, camera);
          } finally {
            scene.overrideMaterial = override;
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
    setTheme(theme) {
      material.uniforms.strength.value = theme === 'light' ? 0.32 : 0.3;
    },
    dispose() {
      surface.dispose();
      normals.dispose();
      material.dispose();
      quad.dispose();
    },
  };
}
