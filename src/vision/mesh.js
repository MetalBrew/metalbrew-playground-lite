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
    symmetry: spec.symmetry,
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

export function silhouette(mesh, width, height, [f, cx, cy, x, y, z, qw, qx, qy, qz]) {
  const transform = new Matrix4()
    .makeRotationFromQuaternion(new Quaternion(qx, qy, qz, qw))
    .setPosition(x, y, z);
  const mask = new Uint8Array(width * height);
  if (!raster(mesh, width, height, { f, cx, cy }, transform, new Float64Array(mesh.vertices.length), mask))
    throw Error('Model behind camera');
  return mask;
}

export function raster({ vertices, triangles }, width, height, { f, cx, cy }, transform, p, image) {
  const depth = image instanceof Float32Array;
  const m = transform.elements;
  for (let i = 0; i < vertices.length; i += 3) {
    const x = vertices[i], y = vertices[i + 1], z = vertices[i + 2];
    const d = x * m[2] + y * m[6] + z * m[10] + m[14];
    if (d <= 0) return false;
    p[i] = cx + (f * (x * m[0] + y * m[4] + z * m[8] + m[12])) / d;
    p[i + 1] = cy + (f * (x * m[1] + y * m[5] + z * m[9] + m[13])) / d;
    p[i + 2] = 1 / d;
  }
  image.fill(0);
  for (let i = 0; i < triangles.length; i += 3) {
    let a = 3 * triangles[i], b = 3 * triangles[i + 1], c = 3 * triangles[i + 2];
    if (p[a + 1] > p[b + 1]) [a, b] = [b, a];
    if (p[b + 1] > p[c + 1]) [b, c] = [c, b];
    if (p[a + 1] > p[b + 1]) [a, b] = [b, a];
    const top = p[a + 1], mid = p[b + 1], end = p[c + 1];
    for (let row = Math.max(0, Math.ceil(top)); row < Math.min(end, height); row++) {
      const l = row < mid ? a : b, r = row < mid ? b : c;
      const t = (row - top) / (end - top), s = (row - p[l + 1]) / (p[r + 1] - p[l + 1]);
      const u = p[a] + (p[c] - p[a]) * t, v = p[l] + (p[r] - p[l]) * s;
      const start = Math.max(0, Math.ceil(Math.min(u, v))),
        stop = Math.min(width, 1 + Math.floor(Math.max(u, v)));
      if (stop <= start) continue;
      const offset = row * width;
      if (!depth) {
        image.fill(1, offset + start, offset + stop);
        continue;
      }
      const du = p[a + 2] + (p[c + 2] - p[a + 2]) * t;
      const dv = p[l + 2] + (p[r + 2] - p[l + 2]) * s;
      const slope = u === v ? 0 : (dv - du) / (v - u);
      for (let x = start; x < stop; x++)
        image[offset + x] = Math.max(image[offset + x], du + (x - u) * slope);
    }
  }
  return true;
}
