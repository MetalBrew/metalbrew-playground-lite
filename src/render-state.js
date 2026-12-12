import { Matrix4 } from 'three';

export const overlayLayer = 1, emissionLayer = 3;
export const postOcclusionMask = (1 << overlayLayer) | (1 << emissionLayer);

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
        if (object.instanceMatrix && cached.instancesVersion !== object.instanceMatrix.version) {
          const values = object.instanceMatrix.array;
          if (!cached.instances || cached.instances.length !== values.length) { cached.instances = values.slice(); changed = true; }
          else {
            for (let i = 0; i < values.length; i++) if (cached.instances[i] !== values[i]) { changed = true; break; }
            cached.instances.set(values);
          }
          cached.instancesVersion = object.instanceMatrix.version;
        }
        const material = object.material;
        changed ||= !cached.matrix.equals(object.matrixWorld) || cached.geometry !== geometry || cached.position !== position || cached.normal !== normal || cached.material !== material || cached.materialVersion !== material.version || cached.castShadow !== object.castShadow;
        cached.geometry = geometry; cached.position = position; cached.normal = normal; cached.frame = frame;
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
