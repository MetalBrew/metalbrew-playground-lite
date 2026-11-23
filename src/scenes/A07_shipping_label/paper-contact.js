import { Box3, Matrix4, Quaternion, Vector3 } from 'three';
import { movePaper, paperMass, rollPaper } from './paper.js';

const zero = new Vector3();
const a = new Vector3(), b = new Vector3(), axis = new Vector3(), probe = new Vector3(), previous = new Vector3();
const jawNormal = new Vector3(), jawEdgeNormal = new Vector3();
const jawAxis = new Vector3(), jawWidth = new Vector3(), jawPoint = new Vector3();
const gripWidth = new Vector3(), gripNormal = new Vector3(), jawUp = new Vector3(0, 1, 0);
const movement = new Vector3(), swept = new Vector3(), n = new Vector3(), local = new Vector3();
const localEnd = new Vector3(), localStart = new Vector3(), contactNormal = new Vector3();
const rememberedNormal = new Vector3(), rememberedPoint = new Vector3();
const radialA = new Vector3(), radialB = new Vector3(), oldA = new Vector3(), oldB = new Vector3();
const pointA = new Vector3(), currentNormal = new Vector3();
const desiredPosition = new Vector3(), desiredRotation = new Quaternion(), angularStep = new Vector3();
const guardDirection = new Vector3(), guardPoint = new Vector3(), guardOffset = new Vector3(), crossDirection = new Vector3();
const center = new Vector3(), impulse = new Vector3(), rigidVelocity = new Vector3();
const lever = new Vector3(), torque = new Vector3(), tangent = new Vector3(), friction = new Vector3();

function rigidInverseMass(direction, r, linear, inertia) {
  const { x, y, z } = torque.crossVectors(r, direction);
  return linear.x * direction.x ** 2 + linear.y * direction.y ** 2 + linear.z * direction.z ** 2 +
    x * (inertia.m11 * x + 2 * (inertia.m12 * y + inertia.m13 * z)) +
    y * (inertia.m22 * y + 2 * inertia.m23 * z) + inertia.m33 * z * z;
}
const pose = new Quaternion(), spin = new Quaternion(), basis = new Matrix4();
const sectionSpan = new Vector3(), sectionBase = new Vector3();
const stripMid = new Vector3(), stripWidth = new Vector3(), interiorPoint = new Vector3();
const ribbonCorners = Array.from({ length: 4 }, () => new Vector3());
const ribbonPrevious = Array.from({ length: 4 }, () => new Vector3());
const ribbonSweep = Array.from({ length: 4 }, () => new Vector3());
const sweepBounds = new Box3();
const patchCenter = new Vector3(), patchPrevious = new Vector3();
const firstTriangle = [0, 2, 3], secondTriangle = [0, 3, 1];
const clipA = new Float64Array(88), clipB = new Float64Array(88);
const crossSigns = [-1, 1];
const worldHalf = new Vector3(), worldMid = new Vector3(), transform = new Matrix4();
const bounds = new Box3();
const bands = [-1, 0, 1], midBands = [-1, 1];
const skin = .000045, near = .00055;
const robot = -3, scenery = -2, object = -1;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const asLocal = (p, at, q) => p.sub(at).applyQuaternion(q);
const bondedTwin = (node) => node.master && (node.master.label === node ? node.master.liner : node.master.label);
const bearingFor = (node) => node && (node.bearing ?? bondedTwin(node)?.bearing);

function frame(id) {
  const position = new Vector3(), rotation = new Quaternion();
  return { id, translation: () => position, rotation: () => rotation, update(p, q) {
    position.fromArray(p, id * 3);
    const o = id * 4;
    rotation.set(q[o + 1], q[o + 2], q[o + 3], q[o]);
  } };
}

function geomQuat(out, matrix, id) {
  const o = id * 9;
  basis.set(matrix[o], matrix[o + 1], matrix[o + 2], 0, matrix[o + 3], matrix[o + 4], matrix[o + 5], 0,
    matrix[o + 6], matrix[o + 7], matrix[o + 8], 0, 0, 0, 0, 1);
  return out.setFromRotationMatrix(basis);
}

function meshPoints(model, id) {
  const mesh = model.geom_dataid[id], start = model.mesh_vertadr[mesh] * 3;
  return model.mesh_vert.slice(start, start + model.mesh_vertnum[mesh] * 3);
}

function fingerPoints(model, id) {
  const matrix = model.geom_quat, s = id * 4;
  const rot = new Quaternion(matrix[s + 1], matrix[s + 2], matrix[s + 3], matrix[s]);
  const at = new Vector3().fromArray(model.geom_pos, id * 3), points = meshPoints(model, id);
  for (let i = 0; i < points.length; i += 3) a.fromArray(points, i).applyQuaternion(rot).add(at).toArray(points, i);
  return points;
}

function pointBounds(points) {
  const out = new Box3();
  for (let i = 0; i < points.length; i += 3) out.expandByPoint(a.fromArray(points, i));
  return out;
}

function meshProxy(model, id, convex) {
  const points = meshPoints(model, id), localBox = pointBounds(points), planes = [];
  if (convex) {
    const mesh = model.geom_dataid[id], count = model.mesh_polynum[mesh], start = model.mesh_polyadr[mesh];
    const dirs = [];
    if (count > 0 && count <= 40) {
      const data = model.mesh_polynormal;
      for (let i = 0; i < count; i++) dirs.push(new Vector3().fromArray(data, (start + i) * 3).normalize());
    } else for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
      if (x || y || z) dirs.push(new Vector3(x, y, z).normalize());
    }
    for (const normal of dirs) {
      let offset = -Infinity;
      for (let i = 0; i < points.length; i += 3) offset = Math.max(offset, normal.dot(a.fromArray(points, i)));
      planes.push({ normal, offset });
    }
  }
  return { localBox, planes };
}

function entry(id, tag, body, localBox, planes = [], finger = false, friction = .85) {
  if (!planes.length) for (let i = 0; i < 3; i++) for (const sign of [-1, 1]) {
    planes.push({ normal: new Vector3().setComponent(i, sign), offset: sign * (sign < 0 ? localBox.min : localBox.max).getComponent(i) });
  }
  return { id, tag, body, localBox, planes, finger, friction,
    worldBox: new Box3(), position: new Vector3(), rotation: new Quaternion(), inv: new Quaternion(),
    oldPosition: new Vector3(), oldInv: new Quaternion(), moving: false, ready: false,
    radius: Math.max(localBox.min.length(), localBox.max.length()) };
}

function readJaw(j) {
  j.at.copy(j.palm.translation()); j.inv.copy(j.palm.rotation()).conjugate();
  const [first, second] = j.pads;
  const p = asLocal(a.copy(first.position), j.at, j.inv), r = asLocal(b.copy(second.position), j.at, j.inv);
  const f = first.localBox, s = second.localBox;
  const v = p.y + f.min.y, w = r.y + s.max.y;
  j.low.set(Math.max(p.x + f.min.x, r.x + s.min.x), w, Math.max(p.z + f.min.z, r.z + s.min.z));
  j.high.set(Math.min(p.x + f.max.x, r.x + s.max.x), v, Math.min(p.z + f.max.z, r.z + s.max.z));
}

function clipLine(entry, from, to, pad) {
  let lo = 0, hi = 1, face = null;
  for (const { normal, offset } of entry.planes) {
    const d0 = normal.dot(from) - offset - pad, d1 = normal.dot(to) - offset - pad;
    if (d0 > 0 && d1 > 0) return null;
    if (d0 > 0 && d1 < d0) {
      const t = d0 / (d0 - d1);
      if (t > lo) { lo = t; face = normal; }
    } else if (d1 > 0 && d0 < d1) hi = Math.min(hi, d0 / (d0 - d1));
    if (lo > hi) return null;
  }
  return { lo, hi, face };
}

function ribbonFootprint(entry, triangle, pad, preferEntry, corners = ribbonCorners) {
  const p = corners[triangle[0]], q = corners[triangle[1]], r = corners[triangle[2]];
  let source = clipA, target = clipB, count = 3;
  source[0] = source[1] = source[3] = source[4] = 0;
  source[2] = source[5] = 1;
  for (const { normal, offset } of entry.planes) {
    const base = normal.dot(p) - offset - pad, u = normal.dot(q) - offset - pad, v = normal.dot(r) - offset - pad;
    if (Math.min(base, u, v) > 0) return null;
    if (Math.max(base, u, v) <= 0) continue;
    const du = u - base, dv = v - base;
    let used = 0;
    for (let j = 0; j < count; j++) {
      const i = j * 2, k = ((j + 1) % count) * 2;
      const x = source[i], y = source[i + 1], X = source[k], Y = source[k + 1];
      const d = base + du * x + dv * y, e = base + du * X + dv * Y;
      if (d <= 0) { target[used++] = x; target[used++] = y; }
      if ((d > 0) !== (e > 0)) {
        const t = d / (d - e);
        target[used++] = x + (X - x) * t; target[used++] = y + (Y - y) * t;
      }
    }
    count = used / 2;
    if (count < 3) return null;
    const swap = source; source = target; target = swap;
  }
  let x = 0, y = 0;
  for (let i = 0; i < count; i++) { x += source[i * 2]; y += source[i * 2 + 1]; }
  const wx = x / count, wy = y / count, wz = 1 - wx - wy;
  patchCenter.copy(p).multiplyScalar(wz).addScaledVector(q, wx).addScaledVector(r, wy);
  if (preferEntry) patchPrevious.copy(ribbonPrevious[triangle[0]]).multiplyScalar(wz)
    .addScaledVector(ribbonPrevious[triangle[1]], wx).addScaledVector(ribbonPrevious[triangle[2]], wy);
  let face, closest = -Infinity, entering, entryTime = -Infinity;
  for (const f of entry.planes) {
    const depth = f.normal.dot(patchCenter) - f.offset;
    if (depth > closest) { closest = depth; face = f; }
    if (!preferEntry) continue;
    const oldGap = f.normal.dot(patchPrevious) - f.offset - pad;
    if (oldGap < 0 || oldGap <= depth - pad) continue;
    const t = oldGap / (oldGap - depth + pad);
    if (t > entryTime) { entering = f; entryTime = t; }
  }
  face = entering ?? face;
  const du = face.normal.dot(q) - face.normal.dot(p), dv = face.normal.dot(r) - face.normal.dot(p);
  let deepest = Infinity;
  for (let i = 0; i < count; i++) {
    const s = source[i * 2], t = source[i * 2 + 1], height = du * s + dv * t;
    if (height < deepest) { deepest = height; sectionBase.set(s, t, 0); }
  }
  return face;
}

function sweptRibbon(entry, triangle, pad) {
  let travel = 0;
  for (const i of triangle) travel = Math.max(travel, ribbonCorners[i].distanceToSquared(ribbonPrevious[i]));
  const slices = Math.min(8, Math.ceil(Math.sqrt(travel) / .0005));
  if (slices < 2) return null;
  for (const { normal, offset } of entry.planes) {
    if (triangle.every(i => Math.min(normal.dot(ribbonCorners[i]), normal.dot(ribbonPrevious[i])) > offset + pad)) return null;
  }
  for (let j = 1; j < slices; j++) {
    for (const i of triangle) ribbonSweep[i].lerpVectors(ribbonPrevious[i], ribbonCorners[i], j / slices);
    const face = ribbonFootprint(entry, triangle, pad, true, ribbonSweep);
    if (face) return face;
  }
  return null;
}

function clipFootprint(length, min, max, origin, along, across, j) {
  const { low, high, sweepLow, sweepHigh } = j;
  let polygon = [[0, min], [length, min], [length, max], [0, max]];
  for (let k = 0; k < 3; k++) for (const sign of [-1, 1]) {
    const margin = k === 1 ? -.00036 : .0005;
    const bound = k === 1 ? (sign > 0 ? sweepHigh : sweepLow) : (sign > 0 ? high : low).getComponent(k);
    const limit = bound * sign - margin;
    const f = along.getComponent(k) * sign, g = across.getComponent(k) * sign, r = origin.getComponent(k) * sign - limit;
    const clipped = [];
    for (let i = 0; i < polygon.length; i++) {
      const p = polygon[i], q = polygon[(i + 1) % polygon.length];
      const d = r + f * p[0] + g * p[1], e = r + f * q[0] + g * q[1];
      if (d <= 0) clipped.push(p);
      if ((d > 0) !== (e > 0)) {
        const t = d / (d - e);
        clipped.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
      }
    }
    if (clipped.length < 3) return null;
    polygon = clipped;
  }
  let x = 0, y = 0, area = 0, clearance = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const [u, v] = polygon[i], [U, V] = polygon[(i + 1) % polygon.length];
    area += u * V - U * v; x += u; y += v;
    const h = origin.y + u * along.y + v * across.y;
    clearance = Math.min(clearance, h - low.y, high.y - h);
  }
  if (area < 4e-7) return null;
  return [x / polygon.length, y / polygon.length, clearance];
}

function gripCandidates(stack, j) {
  const low = j.low, high = j.high;
  if (low.x > high.x || low.z > high.z) return [];
  center.addVectors(low, high).multiplyScalar(.5);
  const hits = [];
  const available = (node) => !node.pin && !node.boxBond && !bondedTwin(node)?.pin;
  for (const { edges } of stack.pieces.values()) for (const { a: first, b: last } of edges) {
    if (!available(first) && !available(last)) continue;
    asLocal(stack.center(first, a), j.at, j.inv);
    asLocal(stack.center(last, b), j.at, j.inv);
    jawAxis.subVectors(b, a);
    const length = jawAxis.length();
    if (length < 1e-5) continue;
    jawAxis.divideScalar(length);
    jawWidth.copy(first.width).add(last.width).applyQuaternion(j.inv);
    jawWidth.addScaledVector(jawAxis, -jawWidth.dot(jawAxis)).normalize();
    const alignment = jawNormal.crossVectors(jawAxis, jawWidth).normalize().y;
    if (alignment * alignment < .84) continue;
    const bonded = !!(first.master && last.master && first.master.liner.piece === last.master.liner.piece && first.master.label.piece === last.master.label.piece);
    const composite = bonded && first.layer === 'label';
    const sole = first.layer === 'label' ? stack.sep * .5 : -stack.sep * .5;
    if (composite) a.addScaledVector(jawEdgeNormal.copy(first.normal).applyQuaternion(j.inv), -sole);
    const thickness = 2 * stack.radius + (composite ? stack.sep : 0);
    const half = Math.min(first.halfWidth, last.halfWidth) - .00025;
    let hit;
    if (bonded && first.layer === 'liner') {
      const labelEdge = first.master.label.halfWidth + .0004;
      const left = clipFootprint(length, labelEdge, half, a, jawAxis, jawWidth, j);
      const right = clipFootprint(length, -half, -labelEdge, a, jawAxis, jawWidth, j);
      hit = left && right ? (left[2] < right[2] ? left : right) : left ?? right;
    } else hit = clipFootprint(length, -half, half, a, jawAxis, jawWidth, j);
    if (!hit || hit[2] > thickness * .5 + .00048) continue;
    const along = hit[0] / length;
    const p = jawPoint.copy(a).addScaledVector(jawAxis, hit[0]).addScaledVector(jawWidth, hit[1]);
    const preferred = along < .5 ? first : last, adjacent = along < .5 ? last : first;
    const eligible = (node) => available(node) && (bonded || !node.master);
    const node = eligible(preferred) ? preferred : eligible(adjacent) ? adjacent : null;
    if (!node) continue;
    const other = node === first ? last : first;
    const score = (p.x - center.x) ** 2 + (p.z - center.z) ** 2 + .002 * Math.abs(p.y - center.y);
    const normalSign = Math.sign(alignment);
    const rotation = pose.setFromUnitVectors(jawNormal, axis.copy(jawUp).multiplyScalar(normalSign));
    const forward = jawAxis.clone().applyQuaternion(rotation).setY(0).normalize();
    hits.push({ node, other: eligible(other) ? other : false, composite, score,
      seat: { point: p.clone().setY(center.y), forward, normalSign, offset: composite ? 0 : sole,
        station: first.s + (last.s - first.s) * along, across: hit[1], low, high } });
  }
  return hits.sort((a, b) => a.score - b.score);
}

export class PaperContact {
  constructor(runtime) {
    this.runtime = runtime;
    const { model, meta } = runtime, { shipping } = meta;
    this.carton = frame(model.geom_bodyid[shipping.carton]);
    this.scissorBodies = new Set([shipping.scissors, shipping.jaw]);
    this.frames = new Map([[this.carton.id, this.carton]]);
    this.entries = [];
    this.colliders = []; this.surfaces = []; this.constraints = []; this.count = 0; this.serial = 0;
    this.manifolds = new WeakMap(); this.inertias = new Map(); this.blocks = [[], []];
    this.radius = shipping.paper.thickness * .5;
    this.sampleRadius = this.radius;
    this.guardP = new self.mj.DoubleBuffer(3 * model.nv);
    this.guardR = new self.mj.DoubleBuffer(3 * model.nv);
    this.velocityBuffer = new self.mj.DoubleBuffer(6);

    const bodyFor = (id) => {
      if (!this.frames.has(id)) this.frames.set(id, frame(id));
      return this.frames.get(id);
    };
    const geom = (id, tag, convex = false) => {
      let shape;
      const type = model.geom_type[id];
      if (type === 0) {
        const span = 4;
        shape = { localBox: new Box3(new Vector3(-span, -span, -span), new Vector3(span, span, 0)), planes: [] };
      } else if (type === 6) {
        a.fromArray(model.geom_size, id * 3);
        shape = { localBox: new Box3(a.clone().negate(), a.clone()), planes: [] };
      } else if (type === 7) shape = meshProxy(model, id, convex);
      else return;
      this.entries.push(entry(id, tag, bodyFor(model.geom_bodyid[id]), shape.localBox, shape.planes, false, this.scissorBodies.has(model.geom_bodyid[id]) ? .42 : model.geom_friction[id * 3]));
    };
    for (const id of shipping.paperSupport) geom(id, scenery);
    geom(shipping.carton, object);
    for (const id of shipping.paperTools) geom(id, object, true);
    for (const id of shipping.scannerGeoms) geom(id, object);
    this.jaws = shipping.fingers.map((pair, side) => {
      const pads = pair.map((ids) => ids.at(-1));
      const palm = bodyFor(model.body_parentid[model.geom_bodyid[pads[0]]]);
      const built = pair.map((ids) => {
        const id = ids.at(-1), body = bodyFor(model.geom_bodyid[id]);
        const localBox = pointBounds(fingerPoints(model, id));
        const carriage = pointBounds(fingerPoints(model, ids[0]));
        const shank = new Box3();
        for (const g of ids.slice(1, -1)) shank.union(pointBounds(fingerPoints(model, g)));
        shank.max.x = Math.min(shank.max.x, localBox.min.x);
        const pad = entry(id, side, body, localBox, [], true, 1.1);
        pad.pad = true;
        this.entries.push(entry(ids[0], side, body, carriage, [], true, .85), pad);
        if (!shank.isEmpty()) this.entries.push(entry(ids[1], side, body, shank, [], true, .85));
        return pad;
      });
      return { side, palm, pads: built, at: new Vector3(), inv: new Quaternion(), low: new Vector3(), high: new Vector3(),
        gap: Infinity, drive: 0, goal: null, slope: .060, row: new Float64Array(meta.driven_v.length) };
    });
    const registered = new Set([...this.entries.map(e => e.id), ...shipping.fingers.flat(2)]);
    for (let id = 0; id < model.ngeom; id++) {
      if (registered.has(id) || !model.geom_contype[id]) continue;
      const movingLink = meta.collision_meta.robot[id];
      geom(id, movingLink ? robot : scenery, movingLink);
    }
    this.writeBodies = [...new Set(this.entries.filter(e => e.tag === object).map(e => e.body.id))];
  }

  reset() {
    this.serial = 0; this.count = 0; this.colliders.length = 0; this.surfaces.length = 0;
    this.manifolds = new WeakMap();
    for (const e of this.entries) { e.ready = false; e.worldBox.makeEmpty(); }
    for (const j of this.jaws) { j.gap = Infinity; j.goal = null; }
    for (const b of this.blocks) b.length = 0;
    this.clearLoads();
  }

  clearLoads() { for (const id of this.writeBodies) this.runtime.data.xfrc_applied.fill(0, id * 6, id * 6 + 6); }
  dispose() { this.velocityBuffer.delete(); this.guardP.delete(); this.guardR.delete(); }

  update() {
    const { data } = this.runtime;
    const { xpos, xquat, geom_xpos, geom_xmat } = data;
    for (const body of this.frames.values()) body.update(xpos, xquat);
    for (const e of this.entries) {
      e.oldPosition.copy(e.position); e.oldInv.copy(e.inv);
      if (e.finger) {
        const palm = this.jaws[e.tag].palm;
        e.position.copy(e.body.translation()); e.rotation.copy(palm.rotation());
      } else {
        e.position.fromArray(geom_xpos, e.id * 3);
        geomQuat(e.rotation, geom_xmat, e.id);
      }
      e.inv.copy(e.rotation).conjugate();
      if (!e.ready) { e.oldPosition.copy(e.position); e.oldInv.copy(e.inv); e.ready = true; }
      const distance = e.position.distanceToSquared(e.oldPosition), turn = e.inv.angleTo(e.oldInv);
      e.moving = distance > 1e-14 || turn > .000015;
      if (!e.moving && !e.swept && !e.worldBox.isEmpty()) continue;
      e.swept = e.moving;
      e.worldBox.copy(e.localBox).applyMatrix4(transform.makeRotationFromQuaternion(e.rotation)).translate(e.position);
      if (e.moving && distance > 0) {
        e.worldBox.min.add(a.copy(e.oldPosition).sub(e.position).min(zero));
        e.worldBox.max.add(a.copy(e.oldPosition).sub(e.position).max(zero));
      }
      e.worldBox.expandByScalar(near + this.radius * 2 + turn * e.radius);
    }
    for (const j of this.jaws) {
      const [p, r] = j.pads;
      if (a.copy(p.position).sub(r.position).applyQuaternion(spin.copy(j.palm.rotation()).conjugate()).y < 0) j.pads.reverse();
      const low = j.low.y, high = j.high.y;
      readJaw(j);
      j.sweepLow = Number.isFinite(j.gap) ? Math.min(low, j.low.y) : j.low.y;
      j.sweepHigh = Number.isFinite(j.gap) ? Math.max(high, j.high.y) : j.high.y;
      const drive = data.qpos[this.runtime.meta.hand_q[j.side][0]], gap = j.high.y - j.low.y;
      j.closing = Number.isFinite(j.gap) && gap < j.gap - 1e-6;
      if (Math.abs(drive - j.drive) > .0008 && Number.isFinite(j.gap)) {
        const slope = -(gap - j.gap) / (drive - j.drive);
        if (slope > .025 && slope < .14) j.slope += (slope - j.slope) * .28;
      }
      j.drive = drive; j.gap = gap;
    }
  }

  grip(stack, hands) {
    for (const j of this.jaws) {
      const i = j.side, cmd = hands[i][0];
      if (cmd < .46) { stack.release(i); stack.slipped[i] = false; j.goal = null; continue; }
      if (stack.slipped[i]) { j.goal = null; continue; }
      let hold = stack.grips[i];
      if (!hold && cmd >= .57 && j.closing && j.gap > -.00024 && j.gap < .004) {
        for (const { node, other, seat, composite } of gripCandidates(stack, j)) {
          stack.setGrip(i, node, j.palm, other, seat);
          hold = stack.grips[i];
          if (hold) { hold.composite = composite; break; }
        }
      }
      if (!hold) { j.goal = null; continue; }
      const composite = hold.composite && hold.pins.some(({ node }) => node.master);
      const mid = (j.high.y + j.low.y) * .5;
      const offset = composite ? 0 : (hold.node.layer === 'label' ? .5 : -.5) * stack.sep;
      for (const pin of hold.pins) if (hold.seat && !pin.node.boxBond) pin.offset.y = mid - offset * hold.seat.normalSign;
      const thickness = 2 * stack.radius + (composite ? stack.sep : 0);
      j.goal = clamp(j.drive + (j.gap - thickness - 2 * skin) / j.slope, 0, .9);
    }
  }

  constrain(stack, velocity, position) {
    const { data, model, meta, hands } = this.runtime, { dt, driven_v, controlled_q } = meta;
    let offset = controlled_q.length, rows;
    for (const j of this.jaws) {
      const side = j.side, grip = stack.grips[side];
      if (grip && j.goal !== null && hands[side][0] >= .46) {
        velocity[offset] = clamp((j.goal - position[offset]) / dt, -meta.hand_speeds[side], meta.hand_speeds[side]);
      }
      offset += meta.hand_a[side].length;
      if ((!grip && !this.blocks[side].length) || !velocity.some((v, i) => i < controlled_q.length && Math.abs(v) > 1e-6)) continue;
      self.mj.mj_jacBody(model, data, this.guardP, this.guardR, j.palm.id);
      const jp = this.guardP.GetView(), jr = this.guardR.GetView(), stride = model.nv;
      desiredPosition.copy(j.palm.translation()); angularStep.set(0, 0, 0);
      for (let i = 0; i < controlled_q.length; i++) {
        const k = driven_v[i], d = dt * velocity[i] + position[i] - data.qpos[controlled_q[i]];
        desiredPosition.x += jp[k] * d; desiredPosition.y += jp[stride + k] * d; desiredPosition.z += jp[2 * stride + k] * d;
        angularStep.x += jr[k] * d; angularStep.y += jr[stride + k] * d; angularStep.z += jr[2 * stride + k] * d;
      }
      const angle = angularStep.length();
      desiredRotation.copy(j.palm.rotation());
      if (angle > 1e-10) desiredRotation.premultiply(spin.setFromAxisAngle(angularStep.divideScalar(angle), angle));
      const excess = stack.guard(side, desiredPosition, desiredRotation, guardDirection, guardPoint);
      if (excess < .00002) continue;
      crossDirection.crossVectors(guardOffset.copy(guardPoint).sub(j.palm.translation()), guardDirection);
      let speed = 0, bias = 0;
      for (let i = 0; i < controlled_q.length; i++) {
        const k = driven_v[i];
        const r = -(jp[k] * guardDirection.x + jp[k + stride] * guardDirection.y + jp[k + 2 * stride] * guardDirection.z +
          jr[k] * crossDirection.x + jr[k + stride] * crossDirection.y + jr[k + 2 * stride] * crossDirection.z);
        j.row[i] = r; speed += r * velocity[i]; bias += r * (position[i] - data.qpos[controlled_q[i]]) / dt;
      }
      const lower = Math.min(-bias, speed + excess / dt, 0);
      if (speed < lower - 1e-8) (rows ??= []).push({ row: j.row, lower });
    }
    return rows;
  }

  measure(entry, p, tolerance) {
    asLocal(local.copy(p), entry.position, entry.inv);
    const { min, max } = entry.localBox, slack = tolerance + this.sampleRadius;
    if (local.x < min.x - slack || local.x > max.x + slack || local.y < min.y - slack || local.y > max.y + slack ||
        local.z < min.z - slack || local.z > max.z + slack) return Infinity;
    let distance = -Infinity;
    for (const { normal, offset } of entry.planes) {
      const d = normal.dot(local) - offset;
      if (d > distance) { distance = d; n.copy(normal); }
    }
    n.applyQuaternion(entry.rotation);
    return distance - this.sampleRadius;
  }

  exempt(stack, node, next, entry) {
    const side = entry.tag;
    if (side < 0 || !stack.grips[side] || !entry.pad) return false;
    const anchored = (n) => n.pin?.sideId === side || bondedTwin(n)?.pin?.sideId === side;
    if (!anchored(node) || next && !anchored(next)) return false;
    const { low, high, at, inv } = this.jaws[side];
    asLocal(local.copy(probe), at, inv);
    return local.x >= low.x && local.x <= high.x && local.z >= low.z && local.z <= high.z &&
      local.y >= low.y - .00045 && local.y <= high.y + .00045;
  }

  prepare(stack) {
    bounds.makeEmpty(); this.count = 0; this.serial++;
    for (const { nodes } of stack.pieces.values()) for (const node of nodes) {
      node.bearing = null;
      bounds.expandByPoint(a.copy(node.p).addScaledVector(node.width, node.halfWidth));
      bounds.expandByPoint(a.copy(node.p).addScaledVector(node.width, -node.halfWidth));
      bounds.expandByPoint(a.copy(node.old).addScaledVector(node.oldWidth, node.halfWidth));
      bounds.expandByPoint(a.copy(node.old).addScaledVector(node.oldWidth, -node.halfWidth));
    }
    this.colliders.length = 0; this.surfaces.length = 0;
    this.hasScissorContact = false;
    bounds.expandByScalar(.001);
    for (const e of this.entries) if (bounds.intersectsBox(e.worldBox)) {
      this.colliders.push(e);
      if (!e.finger) this.surfaces.push(e);
      this.hasScissorContact ||= this.scissorBodies.has(e.body.id);
    }
    if (!this.colliders.length) return;
    this.contacts(stack);
  }

  contacts(stack) {
    const supportOnly = this.colliders.every((entry) => entry.tag === scenery);
    const start = this.count;
    for (const { nodes, offsets } of stack.pieces.values()) for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const offset = (node.layer === 'label' ? .5 : -.5) * stack.sep;
      if (!(node.layer === 'label' && node.master)) {
        for (const band of bands) this.sample(stack, node, null, offset, band);
      }
      if (i) {
        const prev = nodes[i - 1];
        if (this.hasSurfaces) this.coverage(stack, prev, node, offset, offsets, false, this.hasScissorContact);
        if (node.layer === 'label' && node.master && prev.master) continue;
        for (const band of midBands) this.sample(stack, prev, node, offset, band);
        if (!supportOnly) this.interior(stack, prev, node, offset);
      }
    }
    for (let i = start; i < this.count; i++) {
      const c = this.constraints[i], { node, next } = c;
      c.compressed = false;
      if (c.entry.tag !== scenery || c.n.z < .8 || c.gap > .00024) continue;
      if (!node.bearing || c.gap < node.bearing.gap) node.bearing = c;
      if (next && (!next.bearing || c.gap < next.bearing.gap)) next.bearing = c;
    }
    for (let i = start; i < this.count; i++) {
      const c = this.constraints[i], { node, next } = c;
      const other = bearingFor(node) ?? bearingFor(next);
      if (!other || c.entry.body === other.entry.body || c.gap >= .00017) continue;
      const facing = c.n.dot(other.n);
      const above = other.n.dot(local.subVectors(c.entry.position, c.surface));
      c.compressed = above > 0 && facing < -.75;
    }
  }

  separation(c) {
    const { node, next, fraction: wb, n } = c, wa = 1 - wb;
    const localA = c.band * node.halfWidth, localB = next ? c.bandB * next.halfWidth : 0;
    const height = wa * (n.dot(node.p) + c.offsetA * n.dot(node.normal) + localA * n.dot(node.width)) +
      (next ? wb * (n.dot(next.p) + c.offsetB * n.dot(next.normal) + localB * n.dot(next.width)) : 0);
    return c.plane + c.radial - height;
  }

  alignManifold() {
    for (let i = 0; i < this.count; i++) if (!this.constraints[i].compressed && this.separation(this.constraints[i]) > .000085) return true;
    return false;
  }

  get hasSurfaces() { return this.surfaces.length > 0; }

  closeSurfaces(stack, cartonOnly) {
    const start = this.count;
    for (const { nodes, offsets } of stack.pieces.values()) for (let i = 1; i < nodes.length; i++) {
      const a = nodes[i - 1], b = nodes[i];
      if (!paperMass(a) && !paperMass(b)) continue;
      this.coverage(stack, a, b, (b.layer === 'label' ? .5 : -.5) * stack.sep, offsets, cartonOnly);
    }
    return start;
  }

  coverage(stack, node, next, offset, offsets, cartonOnly, swept = false) {
    const first = pointA.copy(node.p).addScaledVector(node.normal, offset);
    const last = interiorPoint.copy(next.p).addScaledVector(next.normal, offset);
    bounds.makeEmpty();
    for (const sign of crossSigns) {
      bounds.expandByPoint(a.copy(first).addScaledVector(node.width, sign * node.halfWidth));
      bounds.expandByPoint(b.copy(last).addScaledVector(next.width, sign * next.halfWidth));
    }
    bounds.expandByScalar(this.radius);
    if (swept) {
      sweepBounds.copy(bounds);
      for (const sign of crossSigns) {
        sweepBounds.expandByPoint(a.copy(node.old).addScaledVector(node.oldNormal, offset).addScaledVector(node.oldWidth, sign * node.halfWidth));
        sweepBounds.expandByPoint(b.copy(next.old).addScaledVector(next.oldNormal, offset).addScaledVector(next.oldWidth, sign * next.halfWidth));
      }
      sweepBounds.expandByScalar(this.radius);
    }
    for (const entry of this.surfaces) {
      const isCarton = entry.body === this.carton, scissors = this.scissorBodies.has(entry.body.id);
      const entering = isCarton || scissors;
      const continuous = swept && scissors;
      if ((cartonOnly && !isCarton) || !(continuous ? sweepBounds : bounds).intersectsBox(entry.worldBox)) continue;
      const radius = this.radius;
      for (let lane = 1; lane < offsets.length; lane++) {
        const lo = offsets[lane - 1], hi = offsets[lane], width = hi - lo;
        asLocal(ribbonCorners[0].copy(node.p).addScaledVector(node.normal, offset).addScaledVector(node.width, lo), entry.position, entry.inv);
        asLocal(ribbonCorners[1].copy(node.p).addScaledVector(node.normal, offset).addScaledVector(node.width, hi), entry.position, entry.inv);
        asLocal(ribbonCorners[2].copy(next.p).addScaledVector(next.normal, offset).addScaledVector(next.width, lo), entry.position, entry.inv);
        asLocal(ribbonCorners[3].copy(next.p).addScaledVector(next.normal, offset).addScaledVector(next.width, hi), entry.position, entry.inv);
        if (entering) {
          asLocal(ribbonPrevious[0].copy(node.old).addScaledVector(node.oldNormal, offset).addScaledVector(node.oldWidth, lo), entry.oldPosition, entry.oldInv);
          asLocal(ribbonPrevious[1].copy(node.old).addScaledVector(node.oldNormal, offset).addScaledVector(node.oldWidth, hi), entry.oldPosition, entry.oldInv);
          asLocal(ribbonPrevious[2].copy(next.old).addScaledVector(next.oldNormal, offset).addScaledVector(next.oldWidth, lo), entry.oldPosition, entry.oldInv);
          asLocal(ribbonPrevious[3].copy(next.old).addScaledVector(next.oldNormal, offset).addScaledVector(next.oldWidth, hi), entry.oldPosition, entry.oldInv);
        }
        const patch = 4 + (lane - 1) * 2;
        const firstFace = ribbonFootprint(entry, firstTriangle, radius, entering);
        const firstSweep = !firstFace && continuous && sweptRibbon(entry, firstTriangle, radius);
        if (firstFace || firstSweep) {
          const w = sectionBase.x + sectionBase.y;
          this.sample(stack, node, next, offset, lo / node.halfWidth, w, entry, patch,
            (lo + (w > 0 ? width * sectionBase.y / w : 0)) / next.halfWidth, firstFace || firstSweep, !!firstSweep);
        }
        const secondFace = ribbonFootprint(entry, secondTriangle, radius, entering);
        const secondSweep = !secondFace && continuous && sweptRibbon(entry, secondTriangle, radius);
        if (secondFace || secondSweep) {
          const w = sectionBase.x;
          this.sample(stack, node, next, offset, (lo + (w < 1 ? width * sectionBase.y / (1 - w) : width)) / node.halfWidth,
            w, entry, patch + 1, hi / next.halfWidth, secondFace || secondSweep, !!secondSweep);
        }
      }
    }
  }

  interior(stack, node, next, offset) {
    const width = Math.max(node.halfWidth, next.halfWidth);
    const extent = stripWidth.copy(node.width).add(next.width).normalize();
    for (const entry of this.colliders) {
      if (entry.tag === scenery) continue;
      stripMid.copy(node.p).lerp(next.p, .5);
      worldHalf.subVectors(next.p, node.p);
      worldHalf.set(Math.abs(worldHalf.x) * .5 + width * Math.abs(extent.x), Math.abs(worldHalf.y) * .5 + width * Math.abs(extent.y),
        Math.abs(worldHalf.z) * .5 + width * Math.abs(extent.z)).addScalar(stack.sep);
      if (!this.inBounds(entry, stripMid, worldHalf)) continue;
      for (let patch = 0; patch < 4; patch++) {
        const fraction = patch / 3;
        interiorPoint.copy(node.p).lerp(next.p, fraction).addScaledVector(node.normal, offset);
        asLocal(localStart.copy(interiorPoint).addScaledVector(extent, -width), entry.position, entry.inv);
        asLocal(localEnd.copy(interiorPoint).addScaledVector(extent, width), entry.position, entry.inv);
        const hit = clipLine(entry, localStart, localEnd, near + this.radius);
        if (!hit) continue;
        const band = hit.lo + hit.hi - 1;
        if (Math.abs(band) > .96 || Math.abs(band) < .10 && (patch === 0 || patch === 3)) continue;
        this.sample(stack, node, next, offset, band, fraction, entry, patch);
      }
    }
  }

  sample(stack, node, next, offset, band, fraction = .5, only = null, patch = 0, bandB = band, face = null, fromSweep = false) {
    const w = next ? 1 - fraction : 1;
    const compound = (station, reach) => !face && station.layer === 'liner' && station.master && Math.abs(reach) * station.halfWidth < station.master.label.halfWidth;
    const left = compound(node, band), right = next && compound(next, bandB);
    this.sampleRadius = this.radius + stack.sep * .5 * (w * Number(Boolean(left)) + (next ? fraction * Number(Boolean(right)) : 0));
    const offsetA = left ? 0 : offset, offsetB = right ? 0 : offset;
    radialA.copy(node.normal).multiplyScalar(offsetA).addScaledVector(node.width, band * node.halfWidth);
    oldA.copy(node.oldNormal).multiplyScalar(offsetA).addScaledVector(node.oldWidth, band * node.halfWidth);
    probe.copy(node.p).add(radialA); previous.copy(node.old).add(oldA);
    if (next) {
      radialB.copy(next.normal).multiplyScalar(offsetB).addScaledVector(next.width, bandB * next.halfWidth);
      oldB.copy(next.oldNormal).multiplyScalar(offsetB).addScaledVector(next.oldWidth, bandB * next.halfWidth);
      probe.lerp(pointA.copy(next.p).add(radialB), fraction);
      previous.lerp(pointA.copy(next.old).add(oldB), fraction);
    }
    worldMid.addVectors(probe, previous).multiplyScalar(.5);
    worldHalf.subVectors(probe, worldMid);
    worldHalf.set(Math.abs(worldHalf.x), Math.abs(worldHalf.y), Math.abs(worldHalf.z));
    const count = only ? 1 : this.colliders.length;
    for (let i = 0; i < count; i++) {
      const entry = only ?? this.colliders[i];
      if (!this.inBounds(entry, worldMid, worldHalf)) continue;
      if (this.exempt(stack, node, next, entry)) continue;
      const boxHold = node.boxBond?.body === entry.body;
      let gap = this.measure(entry, probe, near);
      if (face && (gap <= near || fromSweep)) {
        gap = face.normal.dot(local) - face.offset - this.sampleRadius;
        n.copy(face.normal).applyQuaternion(entry.rotation);
      }
      currentNormal.copy(n);
      swept.copy(previous);
      if (entry.moving) asLocal(swept, entry.oldPosition, entry.oldInv).applyQuaternion(entry.rotation).add(entry.position);
      movement.subVectors(probe, swept);
      if (movement.lengthSq() > .00007 ** 2 && (gap < 0 || gap > near)) {
        const crossing = this.sweep(entry, gap);
        if (crossing < gap || crossing <= skin && currentNormal.dot(contactNormal) < .55) {
          gap = crossing; currentNormal.copy(contactNormal);
        }
      }
      if (gap <= near && (!face || this.scissorBodies.has(entry.body.id))) {
        const sampleId = face ? 16 + patch : only ? 5 + patch : next ? (band < 0 ? 3 : 4) : band + 1;
        gap = this.persist(node, sampleId, entry, gap);
      }
      if (gap > near) continue;
      let c = this.constraints[this.count++];
      if (!c) { c = { n: new Vector3(), at: new Vector3(), surface: new Vector3(), tangentLoad: new Vector3(), tangentPush: new Vector3(), reference: new Vector3() }; this.constraints.push(c); }
      c.node = node; c.next = next; c.fraction = next ? fraction : 0; c.entry = entry; c.gap = gap; c.n.copy(currentNormal); c.surface.copy(probe); c.at.copy(probe).addScaledVector(c.n, -gap - this.sampleRadius);
      c.plane = c.n.dot(node.p) * w + (next ? c.n.dot(next.p) * fraction : 0) - gap + skin;
      c.offsetA = offsetA; c.offsetB = offsetB; c.band = band; c.bandB = bandB;
      c.radial = w * c.n.dot(radialA) + (next ? fraction * c.n.dot(radialB) : 0);
      c.rollable = !!face && this.scissorBodies.has(entry.body.id) && Math.abs(c.n.dot(node.normal)) > .45;
      if (!face && band && (entry.tag === scenery && c.n.z > .45 || entry.body === this.carton) && Math.abs(c.n.dot(node.normal)) > .45) {
        const cross = sectionSpan.copy(node.width).multiplyScalar(node.halfWidth);
        if (next) cross.multiplyScalar(w).addScaledVector(next.width, next.halfWidth * fraction);
        cross.addScaledVector(c.n, -cross.dot(c.n));
        const base = sectionBase.copy(c.at).addScaledVector(cross, -band);
        c.rollable = this.measure(entry, base.addScaledVector(cross, .94), .00012) < .0002 &&
          this.measure(entry, base.addScaledVector(cross, -1.88), .00012) < .0002;
      }
      c.push = 0; c.boxHold = boxHold; c.compressed = false;
      c.tangentPush.set(0, 0, 0);
      c.reference.copy(swept).addScaledVector(radialA, -w);
      if (next) c.reference.addScaledVector(radialB, -fraction);
      c.stick = gap < .00024 && c.n.z > .5 && (entry.tag < 0 || !entry.moving);
    }
    this.sampleRadius = this.radius;
  }

  inBounds(entry, point, half) {
    const { min, max } = entry.worldBox;
    return point.x + half.x >= min.x && point.x - half.x <= max.x && point.y + half.y >= min.y &&
      point.y - half.y <= max.y && point.z + half.z >= min.z && point.z - half.z <= max.z;
  }

  persist(node, sample, entry, gap) {
    let samples = this.manifolds.get(node);
    if (!samples) { samples = []; this.manifolds.set(node, samples); }
    const cache = samples[sample] ??= new Map();
    let history = cache.get(entry.id);
    if (!history) {
      history = { normal: new Vector3(), point: new Vector3(), serial: -2 };
      cache.set(entry.id, history);
    }
    const radius = this.sampleRadius;
    if (history.serial >= this.serial - 1 && gap < 0) {
      rememberedNormal.copy(history.normal).applyQuaternion(entry.rotation);
      if (rememberedNormal.dot(currentNormal) < .5) {
        rememberedPoint.copy(history.point).applyQuaternion(entry.rotation).add(entry.position);
        local.copy(probe).sub(rememberedPoint);
        const distance = local.dot(rememberedNormal) - radius;
        if (distance < skin && distance > -.004 && local.addScaledVector(rememberedNormal, -distance - radius).lengthSq() < .004 ** 2) {
          currentNormal.copy(rememberedNormal);
          gap = distance;
        }
      }
    }
    history.serial = this.serial;
    history.normal.copy(currentNormal).applyQuaternion(entry.inv);
    history.point.copy(probe).addScaledVector(currentNormal, -gap - radius).sub(entry.position).applyQuaternion(entry.inv);
    return gap;
  }

  sweep(entry, gap) {
    const { min, max } = entry.localBox;
    asLocal(localStart.copy(swept), entry.position, entry.inv);
    asLocal(localEnd.copy(probe), entry.position, entry.inv);
    const pad = this.sampleRadius + skin;
    if (Math.min(localStart.x, localEnd.x) > max.x + pad || Math.max(localStart.x, localEnd.x) < min.x - pad ||
        Math.min(localStart.y, localEnd.y) > max.y + pad || Math.max(localStart.y, localEnd.y) < min.y - pad ||
        Math.min(localStart.z, localEnd.z) > max.z + pad || Math.max(localStart.z, localEnd.z) < min.z - pad) return Infinity;
    const start = this.measure(entry, swept, near);
    contactNormal.copy(n);
    if (start <= skin && start >= -.00035 && movement.dot(contactNormal) < 0 && (gap < 0 || gap > near)) {
      return start + movement.dot(contactNormal);
    }
    if (start < 0) return Infinity;
    const hit = clipLine(entry, localStart, localEnd, pad);
    if (!hit?.face) return Infinity;
    contactNormal.copy(hit.face).applyQuaternion(entry.rotation);
    const approach = movement.dot(contactNormal);
    return approach < 0 ? skin + approach * (1 - hit.lo) : Infinity;
  }

  solve(start = 0) {
    for (let i = start; i < this.count; i++) {
      const c = this.constraints[i], { node, next, n } = c;
      if (c.compressed || c.boxHold && (!next || next.boxBond?.body === c.entry.body)) continue;
      const wb = c.fraction, wa = 1 - wb;
      const wA = paperMass(node), wB = next ? paperMass(next) : 0;
      if (!wA && !wB) continue;
      const translationA = wa * wA, translationB = wb * wB;
      const dist = this.separation(c);
      const weight = wa * translationA + wb * translationB;
      const armA = wa * (c.band * node.halfWidth * n.dot(node.normal) - c.offsetA * n.dot(node.width));
      const armB = next ? wb * (c.bandB * next.halfWidth * n.dot(next.normal) - c.offsetB * n.dot(next.width)) : 0;
      const angularA = c.rollable && !node.pin && !node.boxBond && !bondedTwin(node)?.pin ? 3 * wA / node.halfWidth ** 2 : 0;
      const angularB = c.rollable && next && !next.pin && !next.boxBond && !bondedTwin(next)?.pin ? 3 * wB / next.halfWidth ** 2 : 0;
      if (!(weight > 1e-10)) continue;
      const leverage = Math.max(translationA, translationB);
      const dl = clamp(dist / (weight + angularA * armA ** 2 + angularB * armB ** 2), -c.push, .00055 / leverage);
      if (dl) {
        movePaper(node, n, dl * translationA);
        if (next) movePaper(next, n, dl * translationB);
        if (angularA && armA) rollPaper(node, dl * angularA * armA);
        if (angularB && armB) rollPaper(next, dl * angularB * armB);
        c.push += dl;
      }
      if (c.stick && (c.push > 0 || c.tangentPush.lengthSq() > 0)) {
        tangent.copy(node.p).multiplyScalar(wa).sub(c.reference);
        if (next) tangent.addScaledVector(next.p, wb);
        tangent.addScaledVector(n, -tangent.dot(n));
        friction.copy(c.tangentPush).addScaledVector(tangent, -1 / weight).clampLength(0, c.entry.friction * c.push);
        tangent.subVectors(friction, c.tangentPush);
        c.tangentPush.copy(friction);
        movePaper(node, tangent, translationA);
        if (next) movePaper(next, tangent, translationB);
      }
    }
  }

  finish(stack, dt) {
    const attach = new Map(), compressed = new Map(), pads = new Map();
    this.blocks[0].length = this.blocks[1].length = 0;
    const scissors = this.runtime.shipping?.scissorGrip.grip;
    for (let i = 0; i < this.count; i++) {
      const c = this.constraints[i], { node, n, entry } = c;
      const side = entry.tag;
      const penetration = this.separation(c);
      if (side >= 0 && (penetration > .00015 || c.compressed)) this.blocks[side].push(c);
      if (scissors?.carried && this.scissorBodies.has(entry.body.id) && penetration > .00013) {
        const anchored = point => point && (!paperMass(point) || bearingFor(point));
        if (anchored(node) || anchored(c.next)) this.blocks[scissors.side].push(c);
      }
      const force = c.push / (dt * dt);
      if (!c.next && entry.body === this.carton && node.layer === 'label' && !node.master && node.normal.dot(n) > .96 &&
          penetration > -.00016 && (node.boxBond || !node.pin && !c.band)) {
        const existing = attach.get(node);
        if (!existing || force > existing.force) attach.set(node, { force, contact: c });
      }
      if (node.boxBond && entry.body !== node.boxBond.body && node.normal.dot(n) < -.65 && penetration > 0) {
        pads.set(node, Math.max(pads.get(node) || 0, 560 * penetration));
      }
      if (node.master && node.normal.dot(n) * (node.layer === 'label' ? -1 : 1) > .65) {
        const load = Math.max(force, c.compressed ? 560 * penetration : 0);
        compressed.set(node.master, Math.max(compressed.get(node.master) || 0, load));
      }
    }
    this.projectVelocities(dt);
    for (const [bond, pressure] of compressed) stack.press(bond, pressure, stack.linerAdhesive, dt);
    for (const [node, { force, contact }] of attach) {
      const { entry, n: surfaceNormal } = contact;
      const nLocal = contactNormal.copy(surfaceNormal).applyQuaternion(spin.copy(this.carton.rotation()).conjugate());
      const { nodes } = node.piece, i = nodes.indexOf(node);
      if ([nodes[i - 1], nodes[i + 1]].some((p) => p?.boxBond && p.boxBond.normal.dot(nLocal) < .99)) continue;
      let aligned = .9995, faceOffset;
      local.copy(surfaceNormal).applyQuaternion(entry.inv);
      for (const face of entry.planes) {
        const facing = face.normal.dot(local);
        if (facing > aligned) { aligned = facing; faceOffset = face.offset; }
      }
      if (faceOffset !== undefined) stack.paste(node, this.carton, force, dt, surfaceNormal, surfaceNormal.dot(entry.position) + faceOffset + skin);
    }
    for (const [node, pressure] of pads) stack.paste(node, this.carton, pressure, dt);
  }

  pressing(label, liner) {
    if (label.pin || liner.pin) return true;
    for (let i = 0; i < this.count; i++) {
      const c = this.constraints[i];
      if (c.entry.tag >= 0 && c.push > 0 && (c.node === label || c.next === label) && c.n.dot(label.normal) < -.75) return true;
    }
    return false;
  }

  bodyMass(body) {
    const { model, data } = this.runtime, id = body.id;
    const center = new Vector3().fromArray(data.xipos, id * 3);
    const linear = new Vector3().setScalar(1 / model.body_mass[id]);
    const m = data.ximat, o = id * 9, slots = model.body_inertia;
    const el = (i, j) => m[o + 3 * i] * m[o + 3 * j] / slots[id * 3] +
      m[o + 3 * i + 1] * m[o + 3 * j + 1] / slots[id * 3 + 1] + m[o + 3 * i + 2] * m[o + 3 * j + 2] / slots[id * 3 + 2];
    const inertia = { m11: el(0, 0), m12: el(0, 1), m13: el(0, 2), m22: el(1, 1), m23: el(1, 2), m33: el(2, 2) };
    self.mj.mj_objectVelocity(model, data, self.mj.mjtObj.mjOBJ_BODY.value, id, this.velocityBuffer, 0);
    const vel = this.velocityBuffer.GetView();
    return { center, linear, inertia, spin: new Vector3().fromArray(vel), velocity: new Vector3().fromArray(vel, 3) };
  }

  pushBody(id, change, point, dynamic, dt) {
    const load = this.runtime.data.xfrc_applied, offset = id * 6;
    dynamic.velocity.addScaledVector(change, dynamic.linear.x);
    lever.copy(point).sub(dynamic.center);
    torque.crossVectors(lever, change);
    const I = dynamic.inertia, x = torque.x, y = torque.y, z = torque.z;
    dynamic.spin.x += I.m11 * x + I.m12 * y + I.m13 * z;
    dynamic.spin.y += I.m12 * x + I.m22 * y + I.m23 * z;
    dynamic.spin.z += I.m13 * x + I.m23 * y + I.m33 * z;
    load[offset] += change.x / dt; load[offset + 1] += change.y / dt; load[offset + 2] += change.z / dt;
    load[offset + 3] += x / dt; load[offset + 4] += y / dt; load[offset + 5] += z / dt;
  }

  projectVelocities(dt) {
    this.inertias.clear();
    for (let i = 0; i < this.count; i++) {
      const c = this.constraints[i], { node, next, fraction: wb, n, entry } = c;
      const wa = 1 - wb;
      c.velocityActive = false;
      if (c.compressed || c.boxHold) continue;
      const ma = wa * paperMass(node), mb = next ? wb * paperMass(next) : 0;
      if (!ma && !mb && !this.scissorBodies.has(entry.body.id)) continue;
      const separation = -this.separation(c);
      const clearance = Math.max(0, separation, c.push > 0 ? 0 : c.gap - skin) / dt;
      if (clearance > .7) continue;
      c.velocityActive = true;
      c.clearance = clearance;
      c.ma = ma; c.mb = mb;
      c.weight = wa * ma + wb * mb;
      c.normalLoad = 0; c.tangentLoad.set(0, 0, 0);
      c.dynamic = null;
      if (entry.tag !== object) continue;
      let mass = this.inertias.get(entry.body);
      if (!mass) {
        const { body } = entry;
        mass = this.bodyMass(body);
        this.inertias.set(body, mass);
      }
      c.dynamic = mass;
      lever.copy(c.at).sub(mass.center);
      c.normalWeight = c.weight + rigidInverseMass(n, lever, mass.linear, mass.inertia);
    }
    for (let pass = 0; pass < 3; pass++) for (let i = 0; i < this.count; i++) {
      const c = this.constraints[pass % 2 ? this.count - i - 1 : i];
      if (!c.velocityActive) continue;
      const { node, next, fraction: wb, n, entry, at, ma, mb, dynamic } = c;
      movement.copy(node.velocity).multiplyScalar(1 - wb);
      if (next) movement.addScaledVector(next.velocity, wb);
      if (dynamic) movement.sub(rigidVelocity.crossVectors(dynamic.spin, lever.copy(at).sub(dynamic.center)).add(dynamic.velocity));
      else if (entry.moving) {
        swept.copy(at).sub(entry.position).applyQuaternion(entry.inv).applyQuaternion(spin.copy(entry.oldInv).conjugate()).add(entry.oldPosition);
        movement.addScaledVector(swept.sub(at), 1 / dt);
      }
      const speed = movement.dot(n), closing = -speed - c.clearance;
      if (closing <= 0 && !c.normalLoad) continue;
      const weight = dynamic ? c.normalWeight : c.weight;
      const normalLoad = Math.max(0, c.normalLoad + closing / weight);
      impulse.copy(n).multiplyScalar(normalLoad - c.normalLoad);
      c.normalLoad = normalLoad;
      tangent.copy(movement).addScaledVector(n, -speed);
      const slip = tangent.length();
      friction.copy(c.tangentLoad);
      if (slip > 1e-8) {
        tangent.divideScalar(slip);
        let mass = c.weight;
        if (dynamic) mass += rigidInverseMass(tangent, lever.copy(at).sub(dynamic.center), dynamic.linear, dynamic.inertia);
        friction.addScaledVector(tangent, -slip / mass);
      }
      friction.clampLength(0, entry.friction * normalLoad);
      impulse.add(friction).sub(c.tangentLoad);
      c.tangentLoad.copy(friction);
      if (ma) {
        node.velocity.addScaledVector(impulse, ma);
        bondedTwin(node)?.velocity.copy(node.velocity);
      }
      if (mb) {
        next.velocity.addScaledVector(impulse, mb);
        bondedTwin(next)?.velocity.copy(next.velocity);
      }
      if (dynamic && impulse.lengthSq() > 1e-18) this.pushBody(entry.body.id, impulse.negate(), at, dynamic, dt);
    }
  }

  guardHand(side, position, rotation, direction, at) {
    const { palm } = this.jaws[side];
    if (!this.blocks[side].length) return 0;
    pose.copy(rotation).multiply(spin.copy(palm.rotation()).conjugate());
    let blocked = 0;
    for (const { at: point, n } of this.blocks[side]) {
      movement.copy(point).sub(palm.translation()).applyQuaternion(pose).add(position).sub(point);
      const advance = movement.dot(n);
      if (advance <= blocked) continue;
      blocked = advance; direction.copy(n); at.copy(point);
    }
    return blocked;
  }

  guard(pin, rotation, direction, at, sep) {
    const { node } = pin;
    gripWidth.copy(pin.side).applyQuaternion(rotation);
    gripNormal.crossVectors(axis.copy(pin.forward).applyQuaternion(rotation), gripWidth).normalize();
    const offset = (node.layer === 'label' ? .5 : -.5) * sep;
    let worst = 0;
    for (const entry of this.colliders) {
      if (entry.tag >= 0 || entry.body === node.boxBond?.body) continue;
      for (const band of bands) {
        const reach = node.halfWidth * band;
        probe.copy(pin.targetNext).addScaledVector(gripWidth, reach).addScaledVector(gripNormal, offset);
        previous.copy(pin.target).addScaledVector(node.width, reach).addScaledVector(node.normal, offset);
        movement.subVectors(probe, previous);
        const gap = this.measure(entry, probe, near);
        const depth = Math.min(skin - gap, -movement.dot(n));
        if (depth > worst) { direction.copy(n).negate(); at.copy(previous); worst = depth; }
      }
    }
    return worst;
  }
}
