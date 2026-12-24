import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Matrix3, Matrix4, Vector3 } from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';

const folder = new URL('./assets/', import.meta.url);
const bytes = readFileSync(new URL('conveyor.fbx', folder));
const source = new FBXLoader().parse(
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  '',
);
source.updateMatrixWorld(true);
const layout = new Matrix4()
  .makeRotationZ(-Math.PI / 6)
  .multiply(new Matrix4().makeScale(0.0184, 0.0184, 0.0184))
  .multiply(new Matrix4().makeTranslation(25, 12, 38));
const parts = new Map(['belt', 'metal', 'paint'].map((name) => [name, []]));
source.traverse((object) => {
  if (!object.isMesh) return;
  const geometry = object.geometry.index ? object.geometry.toNonIndexed() : object.geometry;
  const vertices = geometry.getAttribute('position'),
    normals = geometry.getAttribute('normal');
  const world = new Vector3(),
    position = new Vector3(),
    normal = new Vector3();
  const matrix = layout.clone().multiply(object.matrixWorld),
    normalMatrix = new Matrix3().getNormalMatrix(matrix);
  for (let i = 0; i < vertices.count; i += 3) {
    const heights = [0, 1, 2].map(
      (j) => world.fromBufferAttribute(vertices, i + j).applyMatrix4(object.matrixWorld).z,
    );
    const part = parts.get(
      object.name === 'conveyor'
        ? 'belt'
        : Math.min(...heights) >= -3.01 && !heights.every((height) => Math.abs(height - 1) < 0.01)
          ? 'paint'
          : 'metal',
    );
    const index = part.length / 3 + 1;
    for (let j = 0; j < 3; j++) {
      position.fromBufferAttribute(vertices, i + j).applyMatrix4(matrix);
      normal.fromBufferAttribute(normals, i + j).applyNormalMatrix(normalMatrix);
      part.push(`v ${position.toArray().join(' ')}`, `vn ${normal.toArray().join(' ')}`, '');
    }
    part[part.length - 1] = `f ${index}//${index} ${index + 1}//${index + 1} ${index + 2}//${index + 2}`;
  }
});
for (const [name, lines] of parts) {
  const path = new URL(`${name}.obj`, folder);
  writeFileSync(path, lines.join('\n') + '\n');
  console.log(fileURLToPath(path));
}
