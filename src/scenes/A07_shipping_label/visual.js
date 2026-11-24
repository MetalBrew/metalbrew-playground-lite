import { BufferAttribute, BufferGeometry, CanvasTexture, DynamicDrawUsage, LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshStandardMaterial, SRGBColorSpace, Vector3 } from 'three';
import { fanCount, printLabel } from './barcode.js';

function paperGeometry(length, index) {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(length), 3).setUsage(DynamicDrawUsage));
  geometry.setIndex(new BufferAttribute(index, 1));
  return geometry;
}

class PaperView {
  constructor({ positions, index, uv, radius, printed, meshVersion }, material, unprinted, liner) {
    this.radius = radius;
    this.meshVersion = meshVersion;
    const indices = index instanceof Uint16Array ? index : Uint16Array.from(index);
    this.front = paperGeometry(positions.length, indices);
    this.back = paperGeometry(positions.length, indices.slice().reverse());
    this.front.setAttribute('uv', new BufferAttribute(uv instanceof Float32Array ? uv : Float32Array.from(uv), 2));
    const count = positions.length / 3;
    const edges = new Map();
    for (let i = 0; i < index.length; i += 3) {
      for (let j = 0; j < 3; j++) {
        const a = index[i + j], b = index[i + (j + 1) % 3];
        if (!edges.delete(b * count + a)) edges.set(a * count + b, [a, b]);
      }
    }
    this.boundary = Array.from(edges.values());
    const rimIndices = new Uint16Array(this.boundary.length * 6);
    for (let i = 0; i < this.boundary.length; i++) {
      const k = i * 4;
      rimIndices.set([k, k + 1, k + 2, k, k + 2, k + 3], i * 6);
    }
    this.rim = paperGeometry(this.boundary.length * 12, rimIndices);
    this.mesh = new Mesh(this.front, printed ? material : liner);
    const underside = new Mesh(this.back, printed ? unprinted : liner), sidewall = new Mesh(this.rim, printed ? unprinted : liner);
    this.mesh.add(underside, sidewall);
    for (const face of [this.mesh, underside, sidewall]) {
      face.frustumCulled = false;
      face.receiveShadow = true;
    }
    this.mesh.castShadow = true;
  }

  remove() {
    this.mesh.removeFromParent();
    for (const geometry of [this.front, this.back, this.rim]) geometry.dispose();
  }

  update(positions, normal) {
    const top = this.front.attributes.position.array, bottom = this.back.attributes.position.array;
    for (let i = 0; i < positions.length; i++) {
      const offset = this.radius * normal[i];
      top[i] = positions[i] + offset;
      bottom[i] = positions[i] - offset;
    }
    const side = this.rim.attributes.position.array;
    this.boundary.forEach(([a, b], i) => {
      for (let k = 0; k < 3; k++) {
        side[i * 12 + k] = top[a * 3 + k];
        side[i * 12 + k + 3] = bottom[a * 3 + k];
        side[i * 12 + k + 6] = bottom[b * 3 + k];
        side[i * 12 + k + 9] = top[b * 3 + k];
      }
    });
    for (const geometry of [this.front, this.back, this.rim]) {
      geometry.attributes.position.needsUpdate = true;
      geometry.computeVertexNormals();
    }
  }
}

export function initialize(scene) {
  const root = scene.getObjectByName('mujoco');
  const laser = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: '#ff272d', toneMapped: false, depthWrite: false }));
  const laserCoords = new Float32Array((fanCount - 1) * 6);
  const laserBuffer = new BufferAttribute(laserCoords, 3).setUsage(DynamicDrawUsage);
  laser.geometry.setAttribute('position', laserBuffer);
  laser.frustumCulled = false;
  root.add(laser);
  const pieces = new Map();
  const canvas = document.createElement('canvas');
  canvas.width = 1536; canvas.height = 496;
  printLabel(canvas.getContext('2d'));
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace; texture.anisotropy = 8;
  const material = new MeshStandardMaterial({ map: texture, roughness: .86 });
  const unprinted = new MeshStandardMaterial({ color: '#faf9f4', roughness: .9 });
  const liner = new MeshStandardMaterial({ color: '#cdd2d1', roughness: .86 });
  let revision, spring, springRest;
  const deform = new Matrix4(), translate = new Matrix4(), rotate = new Matrix4(), z = new Vector3(0, 0, 1);
  const end = new Vector3(), start = new Vector3(), next = new Vector3(), middle = new Vector3(), original = new Vector3();
  return ({ status }) => {
    const data = status?.shipping;
    if (!data) return;
    if (data.revision !== revision && data.pieces.every((piece) => piece.index)) {
      const reset = revision?.split(':')[0] !== data.revision.split(':')[0];
      revision = data.revision;
      const live = new Set(data.pieces.map(p => p.id));
      for (const [id, view] of pieces) if (reset || !live.has(id)) { view.remove(); pieces.delete(id); }
      for (const piece of data.pieces) {
        const old = pieces.get(piece.id);
        if (old?.meshVersion === piece.meshVersion && old) continue;
        old?.remove();
        const view = new PaperView(piece, material, unprinted, liner);
        pieces.set(piece.id, view); root.add(view.mesh);
      }
    }
    if (data.revision === revision) for (const piece of data.pieces) pieces.get(piece.id)?.update(piece.positions, piece.normals);
    laserCoords.set(data.laser);
    laserBuffer.needsUpdate = true;
    laser.geometry.setDrawRange(0, data.laser.length / 3);
    laser.visible = data.laser.length > 0;
    if (!spring) {
      spring = scene.getObjectByName(`geom_${data.springGeom}`);
      if (spring) {
        spring.updateMatrix(); springRest = spring.matrix.clone(); spring.matrixAutoUpdate = false;
        start.fromArray(data.springEnds[0]); end.fromArray(data.springEnds[1]);
        original.copy(start).lerp(end, .5).negate();
      }
    }
    if (spring) {
      next.copy(end).applyAxisAngle(z, -data.spring);
      middle.copy(start).add(next).multiplyScalar(.5);
      const angle = Math.atan2(start.y - next.y, start.x - next.x);
      const ratio = Math.max(.18, start.distanceTo(next) / start.distanceTo(end));
      deform.makeTranslation(...middle).multiply(rotate.makeRotationZ(angle)).scale(next.set(ratio, 1, 1));
      spring.matrix.multiplyMatrices(deform, translate.makeTranslation(...original)).multiply(springRest);
      spring.matrixWorldNeedsUpdate = true;
    }
  };
}
