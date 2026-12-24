import { handClosure } from '../../../teleop/hand-skills.js';
import { Quaternion, Vector3 } from 'three';
import { fanCount } from './code128.js';

const minRange = 0.003,
  surfaceOffset = 0.00065;
const rayGroups = [1, 1, 1, 1, 0, 0];
const halfAngle = 0.39,
  angularStep = (2 * halfAngle) / (fanCount - 1);
const slopes = Array.from({ length: fanCount }, (_, i) => Math.tan(i * angularStep - halfAngle));
const scales = slopes.map((slope) => Math.hypot(1, slope));
const polygon = (count) => Array.from({ length: count }, () => ({ x: 0, y: 0, z: 0, u: 0, v: 0 }));

function crossPlane(a, b, out) {
  const t = a.z / (a.z - b.z);
  out.x = a.x + (b.x - a.x) * t;
  out.y = a.y + (b.y - a.y) * t;
  out.u = a.u + (b.u - a.u) * t;
  out.v = a.v + (b.v - a.v) * t;
}

export class BarcodeScanner {
  constructor(meta, model, decode, { maxRange = 0.54, confirm = true } = {}) {
    this.meta = meta;
    this.decode = decode;
    this.maxRange = maxRange;
    this.confirm = confirm;
    this.fingerMask = new Uint32Array(model.ngeom);
    meta.fingers.forEach((pair, side) =>
      pair.forEach((ids, finger) => {
        for (const id of ids) this.fingerMask[id] = 1 << (side * 2 + finger);
      }),
    );
    this.solidIds = new self.mj.IntBuffer(fanCount);
    this.solidDistances = new self.mj.DoubleBuffer(fanCount);
    this.solidNormals = new self.mj.DoubleBuffer(fanCount * 3);
    this.directions = new Array(fanCount * 3);
    this.source = [0, 0, 0];
    this.distances = new Float64Array(fanCount);
    this.normals = new Float64Array(fanCount * 3);
    this.surfaces = new Array(fanCount);
    this.samples = Array.from({ length: fanCount }, () => [0, 0]);
    this.readable = new Uint8Array(fanCount);
    this.sequence = [];
    this.fan = new Float32Array((fanCount - 1) * 6);
    this.origin = new Vector3();
    this.forward = new Vector3();
    this.right = new Vector3();
    this.up = new Vector3();
    this.offset = new Vector3();
    this.direction = new Vector3();
    this.rotation = new Quaternion();
    this.previousHit = new Vector3();
    this.currentHit = new Vector3();
    this.edgeA = new Vector3();
    this.edgeB = new Vector3();
    this.faceNormal = new Vector3();
    this.ribbon = polygon(4);
    this.slice = polygon(2);
  }

  reset() {
    this.time = NaN;
    this.active = false;
    this.code = null;
    this.candidate = null;
    this.read = null;
    this.laserCount = 0;
  }

  isHeld(data, hands) {
    const { scanner, scannerHome: home, scannerGeoms } = this.meta;
    const p = data.xpos,
      i = scanner * 3;
    if (p[i + 2] <= home[2] + 0.027 && (p[i] - home[0]) ** 2 + (p[i + 1] - home[1]) ** 2 <= 0.035 ** 2)
      return false;
    let mask = 0;
    const contacts = data.contact;
    for (let i = 0; i < data.ncon; i++) {
      const contact = contacts.get(i);
      if (scannerGeoms.includes(contact.geom1)) mask |= this.fingerMask[contact.geom2];
      if (scannerGeoms.includes(contact.geom2)) mask |= this.fingerMask[contact.geom1];
      contact.delete();
    }
    contacts.delete();
    return hands.some((hand, i) => ((mask >>> (2 * i)) & 3) === 3 && handClosure(hand) > 0.25);
  }

  solids(model, data) {
    const { scanner } = this.meta,
      p = data.xpos,
      q = data.xquat;
    const { maxRange } = this;
    const i = scanner * 4;
    const rotation = this.rotation.set(q[i + 1], q[i + 2], q[i + 3], q[i]);
    this.origin
      .set(0, -0.0335, 0.103)
      .applyQuaternion(rotation)
      .add(this.offset.fromArray(p, scanner * 3));
    this.origin.toArray(this.source);
    this.forward.set(0, -1, -0.065).applyQuaternion(rotation).normalize();
    this.right.set(1, 0, 0).applyQuaternion(rotation);
    this.up.crossVectors(this.right, this.forward);
    for (let i = 0; i < fanCount; i++) {
      this.direction
        .copy(this.forward)
        .addScaledVector(this.right, slopes[i])
        .divideScalar(scales[i])
        .toArray(this.directions, i * 3);
    }
    self.mj.mj_multiRay(
      model,
      data,
      this.source,
      this.directions,
      rayGroups,
      true,
      scanner,
      this.solidIds,
      this.solidDistances,
      this.solidNormals,
      fanCount,
      maxRange,
    );
    const ids = this.solidIds.GetView(),
      distances = this.solidDistances.GetView();
    this.normals.set(this.solidNormals.GetView());
    this.readable.fill(0);
    for (let i = 0; i < fanCount; i++) {
      const valid = distances[i] > minRange && distances[i] <= maxRange;
      this.distances[i] = valid ? distances[i] : Infinity;
      this.surfaces[i] = valid ? ids[i] : null;
    }
  }

  projectVertex(piece, index, out, radius) {
    const p = index * 3,
      n = piece.normals;
    const offset = this.offset
      .fromArray(piece.positions, p)
      .sub(this.origin)
      .addScaledVector(this.direction.fromArray(n, p), radius);
    out.x = offset.dot(this.right);
    out.y = offset.dot(this.forward);
    out.z = offset.dot(this.up);
    out.u = piece.uv[index * 2];
    out.v = piece.uv[index * 2 + 1];
  }

  intersectFan(piece, a, b, c) {
    const { maxRange } = this;
    if (Math.max(a.y, b.y, c.y) <= 0 || Math.min(a.y, b.y, c.y) > maxRange) return;
    if (Math.min(a.z, b.z, c.z) > 0 || Math.max(a.z, b.z, c.z) < 0) return;
    let count = 0;
    if (a.z > 0 !== b.z > 0) crossPlane(a, b, this.slice[count++]);
    if (b.z > 0 !== c.z > 0) crossPlane(b, c, this.slice[count++]);
    if (c.z > 0 !== a.z > 0) crossPlane(c, a, this.slice[count++]);
    if (count < 2) return;
    const [start, end] = this.slice,
      dx = end.x - start.x,
      dy = end.y - start.y;
    let first = 0,
      last = fanCount - 1;
    if (start.y > 0 && end.y > 0) {
      const a = Math.atan2(start.x, start.y),
        b = Math.atan2(end.x, end.y);
      first = Math.max(0, Math.ceil((Math.min(a, b) + halfAngle) / angularStep - 1e-8));
      last = Math.min(last, Math.floor((Math.max(a, b) + halfAngle) / angularStep + 1e-8));
      if (first > last) return;
    }
    const normal = this.faceNormal
      .crossVectors(
        this.edgeA.set(b.x - a.x, b.y - a.y, b.z - a.z),
        this.edgeB.set(c.x - a.x, c.y - a.y, c.z - a.z),
      )
      .normalize();
    this.offset
      .copy(this.right)
      .multiplyScalar(normal.x)
      .addScaledVector(this.forward, normal.y)
      .addScaledVector(this.up, normal.z);
    for (let i = first; i <= last; i++) {
      const slope = slopes[i],
        den = dx - slope * dy;
      if (Math.abs(den) < 1e-12) continue;
      const t = (slope * start.y - start.x) / den;
      if (t < 0 || t > 1) continue;
      const distance = (start.y + dy * t) * scales[i];
      if (distance <= minRange || distance > maxRange || distance >= this.distances[i]) continue;
      const facing = (normal.x * slope + normal.y) / scales[i],
        j = i * 3;
      const sign = facing > 0 ? -1 : 1;
      this.normals[j] = sign * this.offset.x;
      this.normals[j + 1] = sign * this.offset.y;
      this.normals[j + 2] = sign * this.offset.z;
      this.distances[i] = distance;
      this.surfaces[i] = piece;
      const sample = this.samples[i];
      this.readable[i] = piece.printed && facing < -0.13;
      sample[0] = start.u + (end.u - start.u) * t;
      sample[1] = start.v + (end.v - start.v) * t;
    }
  }

  projectPaper(pieces, radius) {
    for (const piece of pieces) {
      let [a, b, c, d] = this.ribbon;
      const columns = piece.offsets.length;
      this.projectVertex(piece, 0, a, radius);
      this.projectVertex(piece, columns - 1, b, radius);
      for (let i = columns; i < piece.positions.length / 3; i += columns) {
        this.projectVertex(piece, i, c, radius);
        this.projectVertex(piece, i + columns - 1, d, radius);
        this.intersectFan(piece, a, c, d);
        this.intersectFan(piece, a, d, b);
        [a, c] = [c, a];
        [b, d] = [d, b];
      }
    }
  }

  projectLine() {
    let code = null;
    const { sequence, previousHit, currentHit } = this;
    let readableSurface = null;
    sequence.length = 0;
    for (let i = 0; i < fanCount; i++) {
      const distance = this.distances[i];
      const surface = this.surfaces[i];
      let continuous = false;
      if (surface !== null) {
        currentHit
          .copy(this.origin)
          .addScaledVector(this.direction.fromArray(this.directions, i * 3), distance)
          .addScaledVector(this.offset.fromArray(this.normals, i * 3), surfaceOffset);
        continuous =
          i > 0 &&
          Math.abs(distance - this.distances[i - 1]) < 0.04 &&
          previousHit.distanceToSquared(currentHit) < 0.036 ** 2;
        if (continuous) {
          previousHit.toArray(this.fan, this.laserCount * 6);
          currentHit.toArray(this.fan, this.laserCount++ * 6 + 3);
        }
        previousHit.copy(currentHit);
      }
      if (!continuous || surface !== this.surfaces[i - 1] || !this.readable[i]) {
        code ??= this.decode(sequence, readableSurface);
        sequence.length = 0;
      }
      if (this.readable[i]) {
        sequence.push(this.samples[i]);
        readableSurface = surface;
      }
    }
    return code ?? this.decode(sequence, readableSurface);
  }

  update(runtime, project) {
    const { model, data, hands } = runtime;
    if (this.time === data.time) return;
    this.time = data.time;
    this.laserCount = 0;
    this.read = null;
    this.active = this.isHeld(data, hands);
    if (!this.active) {
      this.candidate = null;
      return;
    }
    this.solids(model, data);
    project(this, runtime);
    const code = this.projectLine();
    if (code && (!this.confirm || code === this.candidate)) this.read = this.code = code;
    this.candidate = code;
  }

  dispose() {
    this.solidIds.delete();
    this.solidDistances.delete();
    this.solidNormals.delete();
  }
}
