import { Matrix4 } from 'three';
import { normalizePath } from './store.js';
import { geometrySource, isGeometry } from './geometry.js';
import { part, triangleOBJ } from './obj.js';

export function localOBJ(root, layer = false) {
  if (!root) throw Error('Unknown model body or visual node');
  const parts = [];
  function visit(node, matrix) {
    if (node.isSkinnedMesh || node.isInstancedMesh) throw Error('Expected static geometry');
    if (node.isMesh) parts.push(part(node.geometry, matrix));
    for (const child of node.children) {
      if (!layer && !child.isMesh) continue;
      if (child.matrixAutoUpdate) child.updateMatrix();
      visit(child, matrix.clone().multiply(child.matrix));
    }
  }
  visit(root, layer ? new Matrix4().makeScale(...root.scale.toArray()) : new Matrix4());
  return triangleOBJ(parts);
}

export async function exportOBJ(ctx, { body, source, path }, origin, signal) {
  if (ctx.status().backend !== 'sim') throw Error('Requires SIM');
  if (!/\.obj$/i.test(normalizePath(path))) throw Error('Provide a new .obj path');
  if (!!body === !!source || (source && !isGeometry(normalizePath(source))))
    throw Error('Choose one model source or rigid body');
  const { project } = ctx;
  const original = source && project.files.get(source);
  const { text, ...result } = source
    ? await geometrySource(project, source)
    : localOBJ(ctx.getVisual().bodies.find((node) => node?.userData.name === body));
  signal?.throwIfAborted();
  if (source && original !== project.files.get(source)) throw Error('Model changed: ' + source);
  if (project.files.has(path)) throw Error('File exists: ' + path);
  project.write(path, text, origin);
  return { path, ...result };
}
