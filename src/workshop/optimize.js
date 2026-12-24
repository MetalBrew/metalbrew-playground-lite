import { cadCacheSuffix, isCADCache } from '../../resources/workshop/archive.mjs';
import { parseOBJ, simplifyTriangles } from '../workspace/obj.js';
import { isCAD, isGeometry } from '../workspace/geometry.js';

export function publishFiles(files) {
  return new Map(
    [...files].filter(([path, data]) => {
      if (/^runs(\/|$)/.test(path)) return false;
      return !isCADCache(path, data) || files.get(path.slice(0, -cadCacheSuffix.length)) == null;
    }),
  );
}

export function geometryReview(sizes) {
  const cad = sizes.filter((file) => isCAD(file.path));
  const stem = (path) =>
    path
      .split('/')
      .pop()
      .replace(/\.[^.]+$/, '')
      .toLowerCase();
  const names = new Set(cad.map((file) => stem(file.path)));
  const meshes = sizes.filter(({ path }) => !isCAD(path) && (isGeometry(path) || /\.gltf$/i.test(path)));
  return {
    cad: cad.map((file) => file.path),
    meshes: meshes.map((file) => file.path),
    matchingCADNames: meshes.filter((file) => names.has(stem(file.path))).map((file) => file.path),
  };
}

export async function simplifyOBJ(source, faces) {
  if (typeof source !== 'string' || !Number.isInteger(faces) || faces < 4)
    throw Error('Expected text OBJ and a target triangle count >= 4');
  const { comments, vertices, triangles } = parseOBJ(source);
  const { output, error } = await simplifyTriangles(vertices, triangles, faces);
  const rows = [...comments],
    ids = new Map();
  for (const index of output) {
    if (ids.has(index)) continue;
    ids.set(index, ids.size + 1);
    rows.push('v ' + vertices[index].join(' '));
  }
  for (let i = 0; i < output.length; i += 3)
    rows.push('f ' + [output[i], output[i + 1], output[i + 2]].map((index) => ids.get(index)).join(' '));
  return { text: rows.join('\n') + '\n', before: triangles.length, after: output.length / 3, error };
}
