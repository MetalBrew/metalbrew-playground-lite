export function parseOBJ(source) {
  if (typeof source !== 'string') throw Error('Expected text OBJ');
  const comments = [],
    vertices = [],
    triangles = [];
  for (const line of source.split(/\r?\n/)) {
    const row = line.trim();
    if (!row) continue;
    if (row.startsWith('#')) {
      comments.push(row);
      continue;
    }
    const [kind, ...parts] = row.split(/\s+/);
    const numbers = parts.map(Number);
    if (parts.length !== 3 || !numbers.every((n) => Number.isFinite(Math.fround(n))))
      throw Error('Expected plain triangle OBJ');
    if (kind === 'v') vertices.push(numbers);
    else if (kind === 'f' && numbers.every((i) => Number.isInteger(i) && i > 0))
      triangles.push(numbers.map((i) => i - 1));
    else throw Error('Only v and triangle f records are supported');
  }
  if (!triangles.length || triangles.some((face) => face.some((i) => i >= vertices.length)))
    throw Error('Invalid OBJ indices');
  return { comments, vertices, triangles };
}

export function triangleOBJ(parts, scale = 1) {
  if (!Number.isFinite(scale) || scale <= 0) throw Error('Expected a positive mesh scale');
  const vertices = new Map(),
    faces = [],
    min = [Infinity, Infinity, Infinity],
    max = min.map((n) => -n);
  for (const { positions, indices, reversed } of parts) {
    const count = indices?.length ?? positions.length / 3;
    if (positions.length % 3 || count % 3) throw Error('Expected triangles');
    const remap = [];
    for (let i = 0; i < positions.length; i += 3) {
      const xyz = [0, 1, 2].map((k) => {
        const n = +(positions[i + k] * scale).toFixed(9);
        if (!Number.isFinite(Math.fround(n))) throw Error('Invalid vertex');
        min[k] = Math.min(min[k], n);
        max[k] = Math.max(max[k], n);
        return n;
      });
      const key = xyz.join(' ');
      if (!vertices.has(key)) vertices.set(key, vertices.size + 1);
      remap.push(vertices.get(key));
    }
    const vertex = (i) => remap[indices ? indices[i] : i];
    for (let i = 0; i < count; i += 3) {
      const a = vertex(i),
        b = vertex(i + 1),
        c = vertex(i + 2);
      if (!a || !b || !c) throw Error('Invalid triangle index');
      if (a !== b && b !== c && c !== a) faces.push('f ' + a + ' ' + (reversed ? c + ' ' + b : b + ' ' + c));
    }
  }
  if (!faces.length) throw Error('No triangle geometry');
  const text =
    Array.from(vertices.keys(), (v) => 'v ' + v)
      .concat(faces)
      .join('\n') + '\n';
  return { text, vertices: vertices.size, triangles: faces.length, min, max };
}

export function part(geometry, transform) {
  const positions = geometry.attributes.position.clone();
  if (transform) positions.applyMatrix4(transform);
  return {
    positions: positions.array,
    indices: geometry.index?.array,
    reversed: transform?.determinant() < 0,
  };
}

export async function simplifyTriangles(vertices, triangles, faces) {
  if (triangles.length <= faces) throw Error('Check face count');
  const { MeshoptSimplifier: mesh } = await import('meshoptimizer/simplifier');
  await mesh.ready;
  const indices = new Uint32Array(triangles.flat());
  const [output, error] = mesh.simplify(indices, new Float32Array(vertices.flat()), 3, faces * 3, 0.005, [
    'LockBorder',
  ]);
  if (!output.length || output.length >= indices.length)
    throw Error('No reduction within geometric error limit');
  return { output, error };
}
