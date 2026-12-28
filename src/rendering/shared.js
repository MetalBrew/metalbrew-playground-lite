import * as THREE from 'three';
import { indicatorGlow } from './indicator-glow.js';

function vector(value, size) {
  if (
    !(Array.isArray(value) || value instanceof Float32Array) ||
    value.length !== size ||
    !value.every(Number.isFinite)
  )
    throw Error('Invalid visual vector');
  return value;
}

function color(value) {
  if (typeof value !== 'string' || !/^#[\da-f]{6}$/i.test(value)) throw Error('Expected #rrggbb');
  return value;
}

function shade(material, spec) {
  if (spec.color != null) material.color.set(color(spec.color));
  if (spec.emissive != null) material.emissive?.set(color(spec.emissive));
  for (const key of ['opacity', 'metalness', 'roughness']) {
    if (Number.isFinite(spec[key]) && key in material) material[key] = THREE.MathUtils.clamp(spec[key], 0, 1);
  }
  if (spec.opacity != null) material.transparent = material.opacity < 1;
  if (material.map) {
    if (spec.offset) material.map.offset.fromArray(vector(spec.offset, 2));
    if (Number.isFinite(spec.rotation)) {
      material.map.center.set(0.5, 0.5);
      material.map.rotation = spec.rotation;
    }
  }
}

function create(spec) {
  const geometry = () => new THREE.BufferGeometry();
  switch (spec.type) {
    case 'light':
      return new THREE.PointLight();
    case 'plane':
      return new THREE.Mesh(
        new THREE.PlaneGeometry(...vector(spec.size, 2)),
        new THREE.MeshBasicMaterial({
          toneMapped: false,
          transparent: !!spec.transparent,
          alphaTest: spec.transparent ? 0.08 : 0,
        }),
      );
    case 'points':
      return new THREE.Points(geometry(), new THREE.PointsMaterial({ size: 0.01 }));
    case 'lines':
      return new THREE.LineSegments(
        geometry(),
        new THREE.LineBasicMaterial({ toneMapped: false, depthWrite: false }),
      );
    case 'mesh':
      return new THREE.Mesh(geometry(), new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }));
    case 'instances': {
      if (!Number.isInteger(spec.count) || spec.count < 1 || spec.count > 65536)
        throw Error('Invalid instance count');
      return new THREE.InstancedMesh(geometry(), new THREE.MeshStandardMaterial(), spec.count);
    }
    default:
      throw Error('Unknown drawing type');
  }
}

function attribute(geometry, name, values) {
  if (
    !(values instanceof Float32Array) ||
    values.length > 3_000_000 ||
    values.length % 3 ||
    !values.every(Number.isFinite)
  )
    throw Error('Expected xyz or rgb Float32Array');
  const current = geometry.getAttribute(name);
  if (current && current.array.length >= values.length) {
    current.array.set(values);
    current.needsUpdate = true;
  } else {
    if (current) geometry.dispose();
    geometry.setAttribute(name, new THREE.BufferAttribute(values, 3).setUsage(THREE.DynamicDrawUsage));
  }
}

function patch(object, spec) {
  const { geometry, material } = object;
  for (const key of ['position', 'scale']) if (spec[key]) object[key].fromArray(vector(spec[key], 3));
  if (spec.quaternion) object.quaternion.fromArray(vector(spec.quaternion, 4));
  if (typeof spec.visible === 'boolean') object.visible = spec.visible;
  if (object.isLight) {
    if (spec.color) object.color.set(color(spec.color));
    if (Number.isFinite(spec.intensity)) object.intensity = spec.intensity;
    return;
  }
  if (object.isPoints && Number.isFinite(spec.size)) material.size = spec.size;
  if (object.isInstancedMesh && spec.matrices) {
    object.instanceMatrix.array.set(vector(spec.matrices, object.count * 16));
    object.instanceMatrix.needsUpdate = true;
  }
  if (spec.positions) {
    attribute(geometry, 'position', spec.positions);
    geometry.setDrawRange(0, spec.positions.length / 3);
    if (object.isMesh) geometry.computeVertexNormals();
  }
  if (spec.colors) {
    attribute(geometry, 'color', spec.colors);
    if (!material.vertexColors) material.needsUpdate = material.vertexColors = true;
  }
  if (spec.map) {
    const image = spec.map;
    if (!(image instanceof ImageData) || image.width * image.height > 4194304)
      throw Error('Invalid drawing texture');
    if (material.map?.image.width !== image.width || material.map.image.height !== image.height) {
      material.map?.dispose();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      material.map = new THREE.CanvasTexture(canvas);
      material.map.colorSpace = THREE.SRGBColorSpace;
      material.map.anisotropy = 8;
      material.needsUpdate = true;
    }
    material.map.image.getContext('2d').putImageData(image, 0, 0);
    material.map.needsUpdate = true;
  }
  shade(material, spec);
}

// Resources belong to the model. No caller-provided property paths or shaders.
export function sharedDrawing({ root, nodes, invalidate, refresh }) {
  const scales = new WeakMap(),
    objects = new Map(),
    materials = new Map(),
    indicators = new Map();
  root.traverse((mesh) => {
    const name = mesh.material?.name?.split('/').at(-1);
    if (!name) return;
    if (!materials.has(name)) materials.set(name, []);
    materials.get(name).push(mesh);
  });
  function remove(id) {
    const object = objects.get(id);
    if (!object) return;
    objects.delete(id);
    object.removeFromParent();
    object.dispose?.();
    object.geometry?.dispose();
    object.material?.map?.dispose();
    object.material?.dispose();
  }
  return (batch) => {
    if (!Array.isArray(batch) || batch.length > 4096) throw Error('Invalid drawing batch');
    let transforms = false;
    for (const [kind, id, value] of batch) {
      if (kind === 'indicator' && Number.isInteger(id)) {
        const lamp = nodes.geom(id);
        if (!lamp?.material?.emissive) continue;
        if (!indicators.has(lamp)) indicators.set(lamp, indicatorGlow(lamp));
        indicators.get(lamp)(!!value);
        continue;
      }
      if (typeof id !== 'string' || id.length > 256) throw Error('Invalid drawing id');
      if (kind === 'remove') remove(id);
      else if (kind === 'visible') {
        const node = root.getObjectByName(id);
        if (!node) continue;
        node.visible = !!value;
        if (!scales.has(node)) scales.set(node, node.scale.clone());
        if (value) node.scale.copy(scales.get(node));
        else node.scale.setScalar(0);
        node.updateMatrix();
        transforms = true;
      } else if (kind === 'material') {
        for (const mesh of materials.get(id) ?? []) {
          if (typeof value.castShadow === 'boolean') mesh.castShadow = value.castShadow;
          shade(mesh.material, value);
        }
      } else if (kind === 'draw') {
        if (!objects.has(id)) {
          if (objects.size >= 1024) throw Error('Too many drawings');
          if (value.body != null && !Number.isInteger(value.body)) throw Error('Invalid drawing body');
          const parent = value.body == null ? root : nodes.body(value.body);
          if (!parent?.isObject3D) throw Error('Missing drawing body');
          const object = create(value);
          object.frustumCulled = false;
          parent.add(object);
          objects.set(id, object);
        }
        patch(objects.get(id), value);
      } else throw Error('Invalid drawing operation');
    }
    if (transforms) refresh();
    if (batch.length) invalidate();
  };
}

export async function sharedExtension(context, call) {
  const apply = sharedDrawing(context);
  apply(await call('initialize'));
  let queued, running, failed, disposed;
  async function draw() {
    try {
      while (queued && !disposed) {
        const frame = queued;
        queued = null;
        const batch = await call('frame', frame);
        if (!disposed) apply(batch);
      }
    } catch (error) {
      failed = true;
      if (!disposed) console.error(error);
      return error;
    } finally {
      running = null;
    }
  }
  return {
    update({ poses, status, sceneRevision, reset }) {
      if (disposed || (failed && !reset)) return;
      failed = false;
      queued = { poses, status, sceneRevision, reset: reset || queued?.reset };
      running ??= draw();
      if (reset)
        return running.then((error) => {
          if (error) throw error;
        });
    },
    dispose() {
      disposed = true;
      queued = null;
    },
  };
}
