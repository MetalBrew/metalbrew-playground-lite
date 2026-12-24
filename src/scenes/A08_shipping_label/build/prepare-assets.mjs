import initOCCT from 'occt-import-js';
import { readFileSync, writeFileSync } from 'node:fs';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { Vector3 } from 'three';
import { MeshoptSimplifier } from 'meshoptimizer';

const [scissors, scanner] = process.argv.slice(2);
if (!scissors) throw new Error('用法：node prepare-assets.mjs scissor.step [scanner.obj 或 -]');
const occt = await initOCCT();
const cad = occt.ReadStepFile(readFileSync(scissors), {
  linearUnit: 'millimeter',
  linearDeflectionType: 'absolute_value',
  linearDeflection: 0.07,
  angularDeflection: 0.28,
});
if (!cad.success || cad.meshes.length !== 3 || cad.root.children[0]?.name !== 'scissor v4')
  throw new Error('STEP 必须包含 scissor v4 的两片刀体和弹簧');
await MeshoptSimplifier.ready;

function save(name, stock, faces, transform, limit, directory = './assets/') {
  const indices = [],
    vertices = [],
    unique = new Map(),
    imported = [];
  for (let i = 0; i < stock.length; i += 3) {
    const p = transform([stock[i], stock[i + 1], stock[i + 2]]).map((n) => Math.round(n * 1e6));
    const key = p.join(',');
    if (!unique.has(key)) {
      unique.set(key, vertices.length / 3);
      vertices.push(...p.map((n) => n / 1e6));
    }
    imported.push(unique.get(key));
  }
  for (let i = 0; i < faces.length; i += 3) {
    const a = imported[faces[i]],
      b = imported[faces[i + 1]],
      c = imported[faces[i + 2]];
    if (a !== b && b !== c && c !== a) indices.push(a, b, c);
  }
  const positions = Float32Array.from(vertices);
  const [simplified] = MeshoptSimplifier.simplify(
    Uint32Array.from(indices),
    positions,
    3,
    Math.min(indices.length, 3 * limit),
    0.008,
  );
  const map = new Map(),
    lines = [],
    triangles = [];
  for (let i = 0; i < simplified.length; i += 3) {
    triangles.push(
      `f ${Array.from(simplified.subarray(i, i + 3), (index) => {
        if (!map.has(index)) {
          lines.push(`v ${vertices.slice(index * 3, index * 3 + 3).join(' ')}`);
          map.set(index, map.size + 1);
        }
        return map.get(index);
      }).join(' ')}`,
    );
  }
  writeFileSync(new URL(`${directory}${name}.obj`, import.meta.url), [...lines, ...triangles, ''].join('\n'));
}

const [px, py, pz] = [0.434747399531398, -24.4762225322634, 1.46742493967989];
const scale = 0.00145,
  heel = 0.0118,
  tip = 0.13687;
function fromCad([x, y, z]) {
  const station = (y - py) * scale;
  return [(x - px) * scale, station > heel ? heel + (station - heel) * 2.34 : station, (z - pz) * scale];
}
function blade(section, side) {
  const [x, y, z] = fromCad(section);
  const blend = Math.min(1, Math.max(0, (y - 0.006) / 0.0058));
  const edge = 0.000191;
  const taper = Math.min(1, Math.max(0, (edge + x * side) / 0.0034), Math.max(0, (tip - y) / 0.012));
  return [x, y, z * (1 - blend * 0.8 * (1 - taper)) + side * blend * 0.00036];
}
for (const [i, name] of ['fixed-blade', 'moving-blade', 'spring'].entries()) {
  const { attributes, index } = cad.meshes[i];
  save(
    name,
    attributes.position.array,
    index.array,
    i === 2 ? fromCad : (p) => blade(p, i === 0 ? -1 : 1),
    i === 2 ? 1600 : 1000,
  );
}
if (scanner && scanner !== '-') {
  const obj = new OBJLoader().parse(readFileSync(scanner, 'utf8'));
  const v = new Vector3();
  for (const name of ['scanner', 'stand', 'button', 'monitor']) {
    const mesh = obj.getObjectByName(name),
      buffer = mesh.geometry.getAttribute('position'),
      points = new Float32Array(buffer.count * 3);
    mesh.updateWorldMatrix(true, false);
    for (let i = 0; i < buffer.count; i++)
      v.fromBufferAttribute(buffer, i)
        .applyMatrix4(mesh.matrixWorld)
        .toArray(points, i * 3);
    save(
      name,
      points,
      Array.from({ length: buffer.count }, (_, i) => i),
      ([x, y, z]) => [x * 0.002, -z * 0.002, (y - (name === 'stand' ? 0 : 1.1)) * 0.002],
      name === 'scanner' ? 3000 : 650,
      '../shared/scanner/assets/',
    );
  }
}
