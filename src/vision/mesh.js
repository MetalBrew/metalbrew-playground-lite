import { Matrix4, Quaternion, Vector3 } from 'three';
import { parseOBJ, simplifyTriangles } from '../workspace/obj.js';

function component({ vertices, triangles }) {
  const parents = Int32Array.from(vertices, (_, i) => i);
  function root(i) {
    while (parents[i] !== i) i = parents[i] = parents[parents[i]];
    return i;
  }
  for (const [a, b, c] of triangles) {
    parents[root(b)] = root(a);
    parents[root(c)] = root(a);
  }
  const sizes = new Uint32Array(vertices.length);
  let best = 0;
  for (const [a] of triangles) {
    const i = root(a);
    if (++sizes[i] > sizes[best]) best = i;
  }
  return triangles.filter(([a]) => root(a) === best);
}

export async function localMesh(text, spec) {
  const mesh = parseOBJ(text);
  const faces = spec.largest ? component(mesh) : mesh.triangles;
  const indices =
    spec.faces && faces.length > spec.faces
      ? (await simplifyTriangles(mesh.vertices, faces, spec.faces)).output
      : new Uint32Array(faces.flat());
  const remap = new Map();
  const [w, x, y, z] = spec.quaternion;
  const rotation = new Quaternion(x, y, z, w).normalize(),
    origin = new Vector3(...spec.origin);
  const min = new Vector3(Infinity, Infinity, Infinity),
    max = min.clone().negate();
  const p = new Vector3();
  const vertices = [];
  for (let i = 0; i < indices.length; i++) {
    const index = indices[i];
    if (!remap.has(index)) {
      p.fromArray(mesh.vertices[index]).multiplyScalar(spec.scale).sub(origin).applyQuaternion(rotation);
      min.min(p);
      max.max(p);
      remap.set(index, vertices.length / 3);
      vertices.push(p.x, p.y, p.z);
    }
    indices[i] = remap.get(index);
  }
  return {
    vertices: new Float32Array(vertices),
    triangles: indices,
    bounds: [min.toArray(), max.toArray()],
    size: max.sub(min).toArray(),
  };
}

export function checkMesh({ vertices, triangles }) {
  if (
    !(vertices instanceof Float32Array) ||
    !(triangles instanceof Uint32Array) ||
    ![vertices, triangles].every((a) => a.length && a.length % 3 === 0 && a.length <= 1500000) ||
    !vertices.every(Number.isFinite) ||
    triangles.some((i) => i >= vertices.length / 3)
  ) {
    throw Error('Expected finite local triangles, at most 500000 vertices and faces');
  }
}

export function silhouette({ vertices, triangles }, width, height, [f, cx, cy, x, y, z, qw, qx, qy, qz]) {
  const transform = new Matrix4()
    .makeRotationFromQuaternion(new Quaternion(qx, qy, qz, qw))
    .setPosition(x, y, z);
  const projected = new Float64Array((vertices.length / 3) * 2),
    v = new Vector3();
  for (let i = 0, j = 0; i < vertices.length; i += 3) {
    v.fromArray(vertices, i).applyMatrix4(transform);
    if (v.z <= 0) throw Error('Model behind camera');
    projected[j++] = cx + (f * v.x) / v.z;
    projected[j++] = cy + (f * v.y) / v.z;
  }
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < triangles.length; i += 3) {
    let a = 2 * triangles[i],
      b = 2 * triangles[i + 1],
      c = 2 * triangles[i + 2];
    if (projected[a + 1] > projected[b + 1]) [a, b] = [b, a];
    if (projected[b + 1] > projected[c + 1]) [b, c] = [c, b];
    if (projected[a + 1] > projected[b + 1]) [a, b] = [b, a];
    const top = projected[a + 1],
      mid = projected[b + 1],
      end = projected[c + 1];
    for (let row = Math.max(0, Math.ceil(top)); row < Math.min(end, height); row++) {
      const l = row < mid ? a : b,
        r = row < mid ? b : c;
      const u = projected[a] + ((projected[c] - projected[a]) * (row - top)) / (end - top);
      const v =
        projected[l] +
        ((projected[r] - projected[l]) * (row - projected[l + 1])) / (projected[r + 1] - projected[l + 1]);
      const start = Math.max(0, Math.ceil(Math.min(u, v))),
        stop = Math.min(width, 1 + Math.floor(Math.max(u, v)));
      if (stop > start) mask.fill(1, row * width + start, row * width + stop);
    }
  }
  return mask;
}
