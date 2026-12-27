import { geometrySource, isGeometry } from './geometry.js';
import {
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  PointLight,
  SphereGeometry,
  SRGBColorSpace,
  TextureLoader,
} from 'three';
import { embeddedGLB } from './glb.js';
import { z } from 'zod/mini';
import { normalizePath } from './store.js';
import { parseOBJ } from './obj.js';
import { virtualCamera } from './observation.js';

const xyz = z.array(z.number()).check(z.length(3));
const id = z.string().check(z.minLength(1));
const meshData = z.object({
  vertices: z.array(xyz).check(z.minLength(3)),
  triangles: z.array(z.array(z.int().check(z.nonnegative())).check(z.length(3))).check(z.minLength(1)),
});
const camera = z.strictObject({
  id,
  position: xyz,
  target: xyz,
  fov: z.optional(z.number().check(z.gte(8), z.lte(140))),
  resolution: z.optional(z.array(z.int().check(z.positive(), z.lte(4096))).check(z.length(2))),
  ev: z.optional(z.number()),
});
const node = z.strictObject({
  id,
  parent: z.optional(id),
  body: z.optional(id),
  replace: z.optional(z.boolean()),
  position: z.optional(xyz),
  rotation: z.optional(xyz),
  scale: z.optional(xyz),
  type: z.enum(['group', 'box', 'plane', 'sphere', 'cylinder', 'mesh', 'glb', 'light']),
  size: z.optional(z.array(z.number().check(z.positive()))),
  color: z.optional(z.string()),
  intensity: z.optional(z.number().check(z.nonnegative())),
  metalness: z.optional(z.number().check(z.gte(0), z.lte(1))),
  roughness: z.optional(z.number().check(z.gte(0), z.lte(1))),
  ...z.partial(meshData).shape,
  file: z.optional(id),
  texture: z.optional(id),
});
const schema = z.strictObject({ nodes: z.array(node), cameras: z._default(z.array(camera), []) });

async function build(spec, project) {
  const { type, size = [], color } = spec;
  if (spec.texture && !['box', 'plane', 'sphere', 'cylinder'].includes(type))
    throw Error('Use texture on a primitive with UVs');
  if (type === 'group') return new Group();
  if (type === 'light') return new PointLight(color, spec.intensity ?? 1);
  if (type === 'glb') {
    const bytes = project.files.get(normalizePath(spec.file));
    return new Group().add(await embeddedGLB(bytes));
  }
  let geometry;
  if (type === 'mesh') {
    const data = spec.file && project.files.get(normalizePath(spec.file));
    let mesh = spec;
    if (spec.file) {
      if (/\.obj$/i.test(spec.file)) mesh = parseOBJ(data);
      else if (isGeometry(spec.file)) mesh = parseOBJ((await geometrySource(project, spec.file)).text);
      else mesh = meshData.parse(JSON.parse(data));
    }
    const { vertices, triangles } = mesh;
    if (!vertices || !triangles || triangles.some((face) => face.some((i) => i >= vertices.length)))
      throw Error('Invalid mesh ' + spec.id);
    geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(vertices.flat(), 3));
    geometry.setIndex(triangles.flat());
    geometry.computeVertexNormals();
  } else {
    if (size.length !== { box: 3, sphere: 1, cylinder: 2, plane: 2 }[type])
      throw Error('Invalid size for ' + spec.id);
    const [x, y, z] = size;
    if (type === 'box') geometry = new BoxGeometry(x, y, z);
    if (type === 'sphere') geometry = new SphereGeometry(x, 40, 24);
    if (type === 'cylinder') geometry = new CylinderGeometry(x, x, y, 48).rotateX(Math.PI / 2);
    if (type === 'plane') geometry = new PlaneGeometry(x, y);
  }
  let map = null;
  if (spec.texture) {
    const data = project.files.get(normalizePath(spec.texture));
    if (!(data instanceof Uint8Array)) throw Error('Expected a workspace image for ' + spec.texture);
    const url = URL.createObjectURL(new Blob([data]));
    try {
      map = await new TextureLoader().loadAsync(url);
      map.colorSpace = SRGBColorSpace;
    } catch {
      throw Error('Cannot decode ' + spec.texture);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  const material = new MeshStandardMaterial({
    map,
    color: color ?? (map ? '#ffffff' : '#dddddd'),
    side: DoubleSide,
    roughness: spec.roughness ?? 0.7,
    metalness: spec.metalness ?? 0,
  });
  const mesh = new Mesh(geometry, material);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

export async function visualLayer(project, path, bodies) {
  const spec = schema.parse(JSON.parse(project.files.get(normalizePath(path))));
  const replaced = new Set();
  const root = new Group(),
    nodes = new Map(),
    anchors = new Map(),
    cameras = new Map();
  root.rotation.x = -Math.PI / 2;
  function dispose() {
    root.removeFromParent();
    root.traverse((object) => {
      object.geometry?.dispose();
      for (const material of [object.material].flat())
        if (material) {
          for (const value of Object.values(material)) if (value?.isTexture) value.dispose();
          material.dispose();
        }
    });
  }
  try {
    for (const view of spec.cameras) {
      if (cameras.has(view.id)) throw Error('Duplicate view ' + view.id);
      virtualCamera(view);
      cameras.set(view.id, view);
    }
    await Promise.all(
      spec.nodes
        .filter(
          (item) => item.type === 'mesh' && item.file && isGeometry(item.file) && !/\.obj$/i.test(item.file),
        )
        .map((item) => geometrySource(project, normalizePath(item.file))),
    );
    for (const item of spec.nodes) {
      if (nodes.has(item.id) || (item.parent && item.body)) throw Error('Invalid node ' + item.id);
      let parent = item.parent ? nodes.get(item.parent) : root;
      if (!parent) throw Error('Define parent before ' + item.id);
      if (item.replace && !item.body) throw Error('Replacement requires a body');
      if (item.replace) replaced.add(item.body);
      if (item.body) {
        const body = bodies.find((b) => b.name === item.body);
        if (!body) throw Error('Unknown body ' + item.body);
        if (!anchors.has(body.id)) {
          const group = new Group();
          root.add(group);
          anchors.set(body.id, group);
        }
        parent = anchors.get(body.id);
      }
      const object = await build(item, project);
      parent.add(object);
      object.name = item.id;
      if (item.position) object.position.fromArray(item.position);
      if (item.rotation) object.rotation.set(...item.rotation);
      if (item.scale) object.scale.fromArray(item.scale);
      nodes.set(item.id, object);
    }
  } catch (error) {
    dispose();
    throw error;
  }
  function update(poses) {
    for (const [id, group] of anchors) {
      const i = id * 7;
      group.position.fromArray(poses, i);
      group.quaternion.set(poses[i + 4], poses[i + 5], poses[i + 6], poses[i + 3]);
    }
  }
  if (anchors.size) update(bodies.flatMap((b) => [...b.position, ...b.quaternion]));
  function show(model, visible) {
    root.visible = visible;
    if (replaced.size) model.setBodyVisibility([...replaced], !visible);
  }
  return { root, nodes, cameras, update, dispose, show, count: nodes.size };
}
