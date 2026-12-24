import { Quaternion, Vector3 } from 'three';

const cutLine = 0.465;
const gravity = 9.81;
const speedLimit = 0.7;
export const contactTravelLimit = 0.00055;
const material = {
  liner: { flex: 7e-5, yield: 0.085, memory: 0.3, tack: 0.018, pressed: 0.046, wetOut: 0.023 },
  label: { flex: 2.0e-4, yield: 0.32, memory: 0.095 },
  carton: { tack: 0.085, pressed: 0.6, wetOut: 0.052 },
};
const ex = new Vector3(1, 0, 0),
  ey = new Vector3(0, 1, 0),
  ez = new Vector3(0, 0, 1);
const d = new Vector3(),
  u = new Vector3(),
  v = new Vector3(),
  turn = new Vector3();
const ga = new Vector3(),
  gc = new Vector3(),
  gb = new Vector3();
const q = new Quaternion(),
  hit = new Vector3(),
  normal = new Vector3();
const separation = new Vector3(),
  crosswiseSamples = [0, -1, 1];
const pastPoint = new Vector3(),
  stationPoint = new Vector3();
const currentUV = new Vector3(),
  pastUV = new Vector3();
const clip = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const stiffness = (current, goal, dt) => current + (goal - current) * (1 - Math.exp(-dt * 22));

function station(x, y, z, s, layer, halfWidth) {
  const p = new Vector3(x + s, y, z);
  return {
    p,
    old: p.clone(),
    velocity: new Vector3(),
    tangent: ex.clone(),
    width: ey.clone(),
    nextWidth: ey.clone(),
    normal: ez.clone(),
    oldWidth: ey.clone(),
    oldNormal: ez.clone(),
    oldTangent: ex.clone(),
    roll: 0,
    axial: new Vector3(),
    s,
    layer,
    halfWidth,
    invMass: 0,
    w: 0,
    mobility: 0,
    master: null,
    pin: null,
    boxBond: null,
  };
}

function edge(a, b) {
  return {
    a,
    b,
    length: b.s - a.s,
    rail: Math.min(a.halfWidth, b.halfWidth),
    axis: new Vector3(),
    wa: 0,
    wb: 0,
    diagonal: 1,
    right: 0,
    off: 0,
    lambda: 0,
  };
}
function hinge(a, b, c, stock) {
  const l = b.s - a.s,
    r = c.s - b.s,
    limit = (l + r) * 24,
    compliance = ((l + r) * 0.5) / stock.flex;
  const lateralLimit = (0.22 * (l + r)) / b.halfWidth;
  return {
    a,
    b,
    c,
    l,
    r,
    limit,
    minDot: Math.cos(limit),
    maxCorrection: 0.2 * Math.min(l, r),
    compliance,
    lateralLimit,
    lateralSlope: Math.tan(lateralLimit),
    stock,
    rest: 0,
    lambda: [0, 0, 0, 0],
  };
}

function shared(node) {
  return node.master && (node.master.label === node ? node.master.liner : node.master.label);
}
function sameSheet(a, b) {
  const first = shared(a)?.piece,
    second = shared(b)?.piece;
  return a.piece === b.piece || first === b.piece || a.piece === second || (!!first && first === second);
}

function inverseMass(node) {
  if (!node.w) return 0;
  const other = shared(node);
  return other ? (node.w * other.w) / (node.w + other.w) : node.w;
}

export function paperMass(node) {
  return node.mobility;
}

export function rollPaper(node, angle) {
  const change = clip(angle, -0.045 - node.roll, 0.045 - node.roll);
  node.roll += change;
  node.width.applyAxisAngle(node.tangent, change);
  node.normal.crossVectors(node.tangent, node.width).normalize();
  const other = shared(node);
  if (other) {
    other.roll = node.roll;
    other.width.copy(node.width);
    other.normal.copy(node.normal);
  }
}

export function movePaper(node, direction, offset) {
  if (!offset) return;
  node.p.addScaledVector(direction, offset);
  const other = shared(node);
  if (other) other.p.addScaledVector(direction, offset);
}

function acceleratePaper(node, direction, speed) {
  if (!speed) return;
  node.velocity.addScaledVector(direction, speed);
  shared(node)?.velocity.copy(node.velocity);
}

function react(node, vector, impulse, dt) {
  node.boxBond?.reaction.addScaledVector(vector, impulse / (dt * dt));
  if (!node.master) return;
  const other = shared(node),
    w = node.w + other.w;
  if (!w) return;
  node.master.reaction.addScaledVector(
    vector,
    (impulse / (dt * dt)) * (node.layer === 'label' ? node.w / w : -node.w / w),
  );
}

function axialWeights(piece) {
  piece.axialActive = false;
  for (const e of piece.edges) {
    const { a, b, length } = e;
    const first = a.master?.liner,
      last = b.master?.liner;
    const duplicate =
      piece.printed &&
      first &&
      last &&
      first.piece === last.piece &&
      Math.abs(last.s - first.s - length) < 1e-8;
    e.massA = duplicate ? 0 : a.mobility;
    e.massB = duplicate ? 0 : b.mobility;
    piece.axialActive ||= !!(e.massA || e.massB);
  }
}

function updateWeights(pieces) {
  for (const { nodes } of pieces) for (const n of nodes) n.mobility = inverseMass(n);
  for (const piece of pieces) axialWeights(piece);
}

function inextensible(piece, dt) {
  if (!piece.axialActive) return;
  const { edges } = piece;
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i],
      { a, b, length, axis, massA: wa, massB: wb } = e;
    if (!(wa + wb)) {
      e.diagonal = 1;
      e.right = e.off = e.wa = e.wb = 0;
      continue;
    }
    const distance = axis.subVectors(b.p, a.p).length();
    if (distance < 1e-10) {
      e.diagonal = 1;
      e.right = e.off = e.wa = e.wb = 0;
      continue;
    }
    axis.divideScalar(distance);
    e.wa = wa;
    e.wb = wb;
    const prev = edges[i - 1];
    e.off = prev?.wb ? -wa * axis.dot(prev.axis) : 0;
    const factor = prev ? e.off / prev.diagonal : 0;
    e.diagonal = wa + wb + (wa + wb) * 1e-6 - factor * e.off;
    e.right = length - distance - (prev ? factor * prev.right : 0);
  }
  for (let i = edges.length - 1; i >= 0; i--) {
    const e = edges[i],
      next = edges[i + 1];
    e.lambda = (e.right - (next ? next.off * next.lambda : 0)) / e.diagonal;
  }
  for (const n of piece.nodes) n.axial.set(0, 0, 0);
  for (const { a, b, axis, wa, wb, lambda } of edges) {
    a.axial.addScaledVector(axis, -wa * lambda);
    b.axial.addScaledVector(axis, wb * lambda);
  }
  let largest = 0;
  for (const n of piece.nodes) largest = Math.max(largest, n.axial.lengthSq());
  const scale = largest > 0.0025 ** 2 ? 0.0025 / Math.sqrt(largest) : 1;
  for (const n of piece.nodes) movePaper(n, n.axial, scale);
  for (const { a, b, axis, lambda } of edges)
    if (!a.master || !b.master) {
      react(a, axis, -scale * lambda, dt);
      react(b, axis, scale * lambda, dt);
    }
}

function curvature(h) {
  u.subVectors(h.b.p, h.a.p).normalize();
  v.subVectors(h.c.p, h.b.p).normalize();
  turn.crossVectors(u, v);
  return Math.atan2(turn.dot(h.b.width), u.dot(v));
}

function rotateSection(node, axis, projection) {
  v.copy(node.nextWidth).addScaledVector(axis, -node.nextWidth.dot(axis)).normalize();
  v.multiplyScalar(Math.sqrt(1 - projection * projection)).addScaledVector(axis, projection);
  node.tangent.applyQuaternion(q.setFromUnitVectors(node.nextWidth, v));
  node.nextWidth.copy(v);
  const twin = shared(node);
  if (twin) {
    twin.tangent.copy(node.tangent);
    twin.nextWidth.copy(v);
  }
}

function limitRail({ a, b, rail }) {
  const wa = a.mobility,
    wb = b.mobility,
    weight = wa + wb;
  if (!weight) return false;
  u.subVectors(b.p, a.p);
  const span = u.length();
  if (span < 1e-8) return false;
  u.divideScalar(span);
  const pa = a.nextWidth.dot(u),
    pb = b.nextWidth.dot(u),
    shear = pb - pa;
  const bound = (span * 0.82) / rail,
    correction = shear - clip(shear, -bound, bound);
  if (Math.abs(correction) < 1e-5) return false;
  if (wa) rotateSection(a, u, pa + (correction * wa) / weight);
  if (wb) rotateSection(b, u, pb - (correction * wb) / weight);
  return true;
}

function ribbonPlane() {
  return { origin: new Vector3(), u: new Vector3(), v: new Vector3(), normal: new Vector3(), valid: false };
}

function setPlane(plane, origin, endU, endV) {
  const { u, v, normal } = plane;
  plane.origin.copy(origin);
  u.subVectors(endU, origin);
  v.subVectors(endV, origin);
  const uu = u.lengthSq(),
    uv = u.dot(v),
    vv = v.lengthSq(),
    determinant = uu * vv - uv * uv;
  plane.valid = determinant > 1e-12;
  if (!plane.valid) return;
  normal.crossVectors(u, v).normalize();
  d.copy(u);
  u.multiplyScalar(vv / determinant).addScaledVector(v, -uv / determinant);
  v.multiplyScalar(uu / determinant).addScaledVector(d, -uv / determinant);
}

function ribbonFaces(planes, a, b, offset, old) {
  const widthA = old ? a.oldWidth : a.width,
    widthB = old ? b.oldWidth : b.width;
  const centerA = old ? a.old : a.p,
    centerB = old ? b.old : b.p;
  const normalA = old ? a.oldNormal : a.normal,
    normalB = old ? b.oldNormal : b.normal;
  stationPoint.copy(centerA).addScaledVector(normalA, offset).addScaledVector(widthA, -a.halfWidth);
  pastPoint.copy(centerB).addScaledVector(normalB, offset).addScaledVector(widthB, -b.halfWidth);
  currentUV.copy(pastPoint).addScaledVector(widthB, 2 * b.halfWidth);
  pastUV.copy(stationPoint).addScaledVector(widthA, 2 * a.halfWidth);
  setPlane(planes[0], stationPoint, pastPoint, currentUV);
  setPlane(planes[1], stationPoint, currentUV, pastUV);
}

function angleConstraint(h, axis, rest, compliance, slot, dt, lower = false) {
  const { a, b, c } = h,
    wa = a.mobility,
    wb = b.mobility,
    wc = c.mobility;
  if (!(wa || wb || wc)) return;
  u.subVectors(b.p, a.p);
  v.subVectors(c.p, b.p);
  u.addScaledVector(axis, -u.dot(axis));
  v.addScaledVector(axis, -v.dot(axis));
  const lu = u.lengthSq(),
    lv = v.lengthSq();
  if (Math.min(lu, lv) < 1e-9) return;
  const old = h.lambda[slot];
  const error = Math.atan2(turn.crossVectors(u, v).dot(axis), u.dot(v)) - rest;
  if (!old && (lower ? error >= 0 : error === 0)) return;
  ga.crossVectors(axis, u).divideScalar(lu);
  gc.crossVectors(axis, v).divideScalar(lv);
  gb.copy(ga).add(gc).negate();
  const qa = ga.lengthSq(),
    qb = gb.lengthSq(),
    qc = gc.lengthSq();
  const w = wa * qa + wb * qb + wc * qc;
  if (!w) return;
  const alpha = compliance / (dt * dt);
  const x = old - (error + alpha * old) / (w + alpha);
  const proposed = (lower ? Math.max(0, x) : x) - old;
  const leverageSq = Math.max(wa * wa * qa, wb * wb * qb, wc * wc * qc);
  const peakSq = proposed * proposed * leverageSq;
  const dl = peakSq > h.maxCorrection ** 2 ? (proposed * h.maxCorrection) / Math.sqrt(peakSq) : proposed;
  h.lambda[slot] = old + dl;
  movePaper(a, ga, dl * wa);
  movePaper(b, gb, dl * wb);
  movePaper(c, gc, dl * wc);
  if (slot === 0) {
    react(a, ga, dl, dt);
    react(b, gb, dl, dt);
    react(c, gc, dl, dt);
  }
}

function bend(h, dt) {
  const { b, compliance } = h;
  angleConstraint(h, b.width, h.rest, compliance, 0, dt);
  angleConstraint(h, b.normal, 0, compliance / 350, 1, dt);
  limitBend(h, dt);
}

function limitBend(h, dt) {
  const { a, b, c } = h;
  u.subVectors(b.p, a.p);
  v.subVectors(c.p, b.p);
  const dot = u.dot(v),
    lateralDot = dot - u.dot(b.normal) * v.dot(b.normal);
  const lateral = normal.crossVectors(v, u).dot(b.normal);
  if (
    (lateralDot >= 0 && Math.abs(lateral) > h.lateralSlope * lateralDot) ||
    (lateralDot < 0 && Math.abs(lateral) > 1e-9)
  ) {
    normal.copy(b.normal).multiplyScalar(Math.sign(lateral));
    angleConstraint(h, normal, -h.lateralLimit, 0, 3, dt, true);
    u.subVectors(b.p, a.p);
    v.subVectors(c.p, b.p);
  }
  if (u.dot(v) >= h.minDot * Math.sqrt(u.lengthSq() * v.lengthSq())) return;
  normal.crossVectors(v, u);
  if (normal.lengthSq() < 1e-16) normal.copy(b.width);
  else normal.normalize();
  angleConstraint(h, normal, -h.limit, 0, 2, dt, true);
}

function couple(bond, dt) {
  const { liner, label } = bond;
  const weight = liner.w + label.w;
  if (!weight) return;
  d.subVectors(label.p, liner.p).divideScalar(weight);
  bond.reaction.addScaledVector(d, 1 / (dt * dt));
  liner.p.addScaledVector(d, liner.w);
  label.p.addScaledVector(d, -label.w);
}

function pose(node, palm, name = '') {
  const r = palm.rotation(),
    at = palm.translation();
  node[`target${name}`].copy(node.offset).applyQuaternion(r).add(at);
  if (!name) {
    node.width.copy(node.side).applyQuaternion(r);
    node.tangent.copy(node.forward).applyQuaternion(r);
  }
}

function attachment(node, position, rotation) {
  const inv = q.copy(rotation).conjugate();
  return {
    offset: node.p.clone().sub(position).applyQuaternion(inv),
    side: node.width.clone().applyQuaternion(inv),
    target: node.p.clone(),
    targetNext: node.p.clone(),
    width: node.width.clone(),
    forward: node.tangent.clone().applyQuaternion(inv),
    tangent: node.tangent.clone(),
  };
}

function pieceMesh(piece, lengthSize, widthSize) {
  const count = piece.nodes.length,
    columns = piece.printed ? 2 : 4;
  const index = new Uint16Array((count - 1) * (columns - 1) * 6),
    uv = new Float32Array(count * columns * 2);
  const offsets = piece.printed
    ? [-widthSize * 0.5, widthSize * 0.5]
    : [-piece.nodes[0].halfWidth, -widthSize * 0.5, widthSize * 0.5, piece.nodes[0].halfWidth];
  for (let i = 0; i < count; i++)
    for (let j = 0; j < columns; j++) {
      const k = i * columns + j;
      uv.set([piece.nodes[i].s / lengthSize + 0.5, 0.5 + offsets[j] / widthSize], k * 2);
      if (i + 1 < count && j + 1 < columns)
        index.set([k, k + columns, k + columns + 1, k, k + columns + 1, k + 1], (i * (columns - 1) + j) * 6);
    }
  return {
    index,
    uv,
    offsets,
    positions: new Float32Array(count * columns * 3),
    normals: new Float32Array(count * columns * 3),
  };
}

export class PaperStack {
  constructor(spec, contact) {
    this.spec = spec;
    this.linerAdhesive = material.liner;
    this.contact = contact;
    this.radius = spec.thickness * 0.5;
    this.sep = spec.thickness + 0.000012;
    this.pieces = new Map();
    this.grips = [null, null];
    this.bonds = [];
    this.slipped = [false, false];
    this.gripOrder = 0;
    this.open = [];
    this.overlap = [];
    this.overlapCount = 0;
    this.overlapEpoch = 0;
    this.next = 0;
    this.revision = 0;
    const [x, y, z] = spec.position,
      [l, w] = spec.size;
    const xs = [
      ...Array.from({ length: 7 }, (_, i) => l * ((cutLine * i) / 6 - 0.5)),
      ...Array.from({ length: 7 }, (_, i) => l * (cutLine + ((1 - cutLine) * (i + 1)) / 7 - 0.5)),
    ];
    const neutral = z + this.sep * 0.5;
    const yaw = spec.yaw ?? 0,
      cosine = Math.cos(yaw),
      sine = Math.sin(yaw);
    const initialStation = (s, layer, halfWidth) => {
      const node = station(x, y, neutral, s, layer, halfWidth);
      node.p.set(x + s * cosine, y + s * sine, neutral);
      node.old.copy(node.p);
      node.tangent.set(cosine, sine, 0);
      node.oldTangent.copy(node.tangent);
      node.width.set(-sine, cosine, 0);
      node.oldWidth.copy(node.width);
      node.nextWidth.copy(node.width);
      return node;
    };
    const label = xs.map((s) => initialStation(s, 'label', w * 0.5));
    const linerSideMargin = 0.012,
      linerEndMargin = 0.024;
    const endStations = [linerEndMargin, 0.014];
    const liner = [
      ...endStations.map((offset) => xs[0] - offset),
      ...xs,
      ...endStations.map((offset) => xs.at(-1) + offset).reverse(),
    ].map((s) => initialStation(s, 'liner', w * 0.5 + linerSideMargin));
    for (let i = 0; i < label.length; i++) this.makeBond(liner[i + endStations.length], label[i]);
    this.addPiece(false, liner);
    this.addPiece(true, label);
    this.update();
  }

  makeBond(liner, label, strength = material.liner.pressed) {
    const bond = { liner, label, strength, reaction: new Vector3(), fatigue: 0 };
    const frame = label.pin ? label : liner;
    const twin = frame === liner ? label : liner;
    twin.tangent.copy(frame.tangent);
    twin.width.copy(frame.width);
    twin.normal.copy(frame.normal);
    liner.master = label.master = bond;
    this.bonds.push(bond);
    return bond;
  }

  addPiece(printed, nodes, id = this.next++) {
    const meshVersion = (this.pieces.get(id)?.meshVersion ?? -1) + 1;
    const piece = {
      id,
      nodes,
      meshVersion,
      printed,
      edges: [],
      hinges: [],
      stock: printed ? material.label : material.liner,
    };
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const spacing = (n.s - (nodes[i - 1]?.s ?? n.s) + ((nodes[i + 1]?.s ?? n.s) - n.s)) * 0.5;
      n.invMass = 1 / (Math.max(0.002, spacing) * 2 * n.halfWidth * this.spec.grammage);
      if (n.w) n.w = n.invMass;
      n.piece = piece;
      if (i) piece.edges.push(edge(nodes[i - 1], n));
      if (i && i < nodes.length - 1) piece.hinges.push(hinge(nodes[i - 1], n, nodes[i + 1], piece.stock));
    }
    Object.assign(piece, pieceMesh(piece, ...this.spec.size));
    this.pieces.set(id, piece);
    return piece;
  }

  center(node, result) {
    return result.copy(node.p).addScaledVector(node.normal, (node.layer === 'label' ? 0.5 : -0.5) * this.sep);
  }

  update() {
    for (const { nodes, offsets, positions, normals } of this.pieces.values())
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        this.center(n, d);
        for (let j = 0; j < offsets.length; j++) {
          const k = (i * offsets.length + j) * 3;
          hit.copy(d).addScaledVector(n.width, offsets[j]).toArray(positions, k);
          n.normal.toArray(normals, k);
        }
      }
  }

  setGrip(side, node, palm, other, seat) {
    if (other === undefined) {
      const { nodes } = node.piece,
        i = nodes.indexOf(node),
        next = nodes[i + 1],
        prev = nodes[i - 1];
      other = next && prev ? (next.s - node.s <= node.s - prev.s ? next : prev) : (next ?? prev);
    }
    const pins = [node, other]
      .filter((n) => n && !n.pin && !shared(n)?.pin)
      .map((n) => {
        const pin = { node: n, ...attachment(n, palm.translation(), palm.rotation()), sideId: side };
        if (seat) {
          pin.forward.copy(seat.forward);
          pin.side.crossVectors(ey, pin.forward).multiplyScalar(seat.normalSign).normalize();
          pin.offset
            .copy(seat.point)
            .addScaledVector(pin.forward, n.s - seat.station)
            .addScaledVector(pin.side, -seat.across);
          pin.offset.y -= seat.offset * seat.normalSign;
        }
        return pin;
      });
    if (!pins.length) return;
    const existing = this.grips[1 - side];
    if (seat && existing && !this.fitGrip(pins, palm, seat, existing)) return;
    for (const pin of pins) {
      pose(pin, palm);
      pin.node.pin = pin;
    }
    this.grips[side] = {
      side,
      pins,
      palm,
      node,
      seat: seat && { normalSign: seat.normalSign },
      order: this.gripOrder++,
      overload: 0,
    };
  }

  fitGrip(pins, palm, seat, existing) {
    const { low, high, point } = seat;
    const inverse = palm.rotation().clone().conjugate();
    const limits = [];
    for (const first of pins)
      for (const second of existing.pins) {
        if (!sameSheet(first.node, second.node)) continue;
        pose(second, existing.palm, 'Next');
        const { x, y, z } = d
          .copy(second.targetNext)
          .sub(palm.translation())
          .applyQuaternion(inverse)
          .sub(first.offset);
        const rest = Math.abs(first.node.s - second.node.s) + 0.000018;
        if (Math.abs(y) > rest) return false;
        limits.push({ x, z, radius: Math.sqrt(rest * rest - y * y) });
      }
    if (!limits.length) return true;
    let x = 0,
      z = 0;
    const x0 = low.x + 0.0005 - point.x,
      x1 = high.x - 0.0005 - point.x;
    const z0 = low.z + 0.0005 - point.z,
      z1 = high.z - 0.0005 - point.z;
    for (let i = 0; i < 8; i++) {
      for (const limit of limits) {
        const dx = x - limit.x,
          dz = z - limit.z,
          distance = Math.hypot(dx, dz);
        if (distance > limit.radius) {
          x = limit.x + (dx * limit.radius) / distance;
          z = limit.z + (dz * limit.radius) / distance;
        }
      }
      x = clip(x, x0, x1);
      z = clip(z, z0, z1);
    }
    if (Math.hypot(x, z) > 0.004 || limits.some((l) => Math.hypot(x - l.x, z - l.z) > l.radius + 0.000035))
      return false;
    for (const pin of pins) {
      pin.offset.x += x;
      pin.offset.z += z;
    }
    return true;
  }

  release(side, overload = false) {
    if (overload) this.slipped[side] = true;
    for (const p of this.grips[side]?.pins ?? []) p.node.pin = null;
    this.grips[side] = null;
  }

  frames() {
    for (const { nodes } of this.pieces.values())
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i],
          prev = nodes[i - 1] ?? n,
          next = nodes[i + 1] ?? n;
        if (n.boxBond) n.tangent.copy(n.boxBond.forward).applyQuaternion(n.boxBond.body.rotation());
        else if (n.pin) n.tangent.copy(n.pin.tangent);
        else n.tangent.subVectors(next.p, prev.p).normalize();
        if (n.boxBond) n.nextWidth.copy(n.boxBond.side).applyQuaternion(n.boxBond.body.rotation());
        else if (n.pin) n.nextWidth.copy(n.pin.width);
        else
          n.nextWidth
            .copy(n.oldWidth)
            .applyQuaternion(q.setFromUnitVectors(n.oldTangent, n.tangent))
            .applyAxisAngle(n.tangent, n.roll);
        n.nextWidth.addScaledVector(n.tangent, -n.nextWidth.dot(n.tangent)).normalize();
        if (n.nextWidth.lengthSq() < 0.5) n.nextWidth.crossVectors(n.normal, n.tangent).normalize();
      }
    for (const { edges } of this.pieces.values())
      for (let pass = 0; pass < 2; pass++)
        for (let i = 0; i < edges.length; i++) {
          const { a, b, length } = edges[pass ? edges.length - 1 - i : i];
          const wa = paperMass(a),
            wb = paperMass(b),
            mobility = wa + wb;
          if (!mobility) continue;
          u.copy(a.nextWidth).applyQuaternion(q.setFromUnitVectors(a.tangent, b.tangent));
          const twist = Math.atan2(turn.crossVectors(u, b.nextWidth).dot(b.tangent), u.dot(b.nextWidth));
          if (Math.abs(twist) < 1e-5) continue;
          const limit = 7 * length;
          const change = twist - clip(twist * 0.88, -limit, limit);
          if (wa) a.nextWidth.applyAxisAngle(a.tangent, (change * wa) / mobility);
          if (wb) b.nextWidth.applyAxisAngle(b.tangent, (-change * wb) / mobility);
        }
    for (const bond of this.bonds) {
      const { liner, label } = bond;
      if (liner.pin) label.nextWidth.copy(liner.nextWidth);
      else if (label.pin) liner.nextWidth.copy(label.nextWidth);
      else label.nextWidth.copy(liner.nextWidth.add(label.nextWidth).normalize());
      if (liner.pin) label.tangent.copy(liner.tangent);
      else if (label.pin) liner.tangent.copy(label.tangent);
      else label.tangent.copy(liner.tangent.add(label.tangent).normalize());
      label.nextWidth.addScaledVector(label.tangent, -label.nextWidth.dot(label.tangent)).normalize();
      liner.nextWidth.copy(label.nextWidth);
    }
    for (let pass = 0; pass < 3; pass++) {
      let adjusted = false;
      for (const { edges, printed } of this.pieces.values())
        for (const edge of edges) {
          if (
            printed &&
            edge.a.master &&
            edge.b.master &&
            edge.a.master.liner.piece === edge.b.master.liner.piece
          )
            continue;
          adjusted = limitRail(edge) || adjusted;
        }
      if (!adjusted) break;
    }
    for (const { nodes } of this.pieces.values())
      for (const n of nodes) {
        n.width.copy(n.nextWidth);
        n.normal.crossVectors(n.tangent, n.width).normalize();
      }
  }

  step(dt, inspect) {
    const damp = Math.exp(-dt * 12);
    for (const grip of this.grips) if (grip) for (const pin of grip.pins) pose(pin, grip.palm);
    this.reconcileGrips(dt);
    for (const bond of this.bonds) bond.reaction.set(0, 0, 0);
    for (const piece of this.pieces.values()) {
      for (const h of piece.hinges) h.lambda.fill(0);
      for (const n of piece.nodes) {
        n.old.copy(n.p);
        n.oldWidth.copy(n.width);
        n.oldNormal.copy(n.normal);
        n.oldTangent.copy(n.tangent);
        n.w = n.invMass;
        n.roll = 0;
        if (n.boxBond) n.boxBond.reaction.set(0, 0, 0);
        if (n.boxRelease) {
          const b = n.boxRelease;
          d.copy(b.offset).applyQuaternion(b.body.rotation()).add(b.body.translation());
          if (n.p.distanceToSquared(d) > 0.0011 ** 2) n.boxRelease = null;
        }
        if (n.pin && !n.boxBond) {
          n.p.copy(n.pin.target);
          n.w = 0;
        } else if (n.boxBond) {
          const b = n.boxBond;
          n.p.copy(b.offset).applyQuaternion(b.body.rotation()).add(b.body.translation());
          n.w = 0;
          n.width.copy(b.side).applyQuaternion(b.body.rotation());
        } else {
          n.velocity.multiplyScalar(damp);
          n.velocity.z -= dt * gravity;
          n.p.addScaledVector(n.velocity.clampLength(0, speedLimit), dt);
        }
      }
    }
    for (const bond of this.bonds)
      if (!bond.liner.w && !bond.label.w) {
        if (bond.liner.pin?.sideId !== bond.label.pin?.sideId) {
          const delta = bond.liner.p.distanceTo(bond.label.p);
          if (delta > 0.00016) bond.force = (delta - 0.00016) * 155;
        }
        if (bond.label.pin && !bond.liner.pin) bond.liner.w = bond.liner.invMass;
        else bond.label.w = bond.label.invMass;
      }
    for (const b of this.bonds) couple(b, dt);
    let list = [...this.pieces.values()];
    updateWeights(list);
    for (let k = 0; k < 8; k++) {
      for (const paper of list) {
        inextensible(paper, dt);
        for (const h of paper.hinges) bend(h, dt);
      }
    }
    for (const { nodes } of list)
      for (const n of nodes) {
        d.subVectors(n.p, n.old).divideScalar(dt);
        if (paperMass(n))
          n.velocity.add(d.sub(n.velocity).clampLength(0, 38 * dt)).clampLength(0, speedLimit);
        else n.velocity.copy(d).clampLength(0, speedLimit);
      }
    this.frames();
    const revision = this.revision;
    inspect?.(this);
    if (this.revision !== revision) {
      list = [...this.pieces.values()];
      updateWeights(list);
    }
    this.contact?.prepare(this, dt);
    this.findOverlaps(list);
    for (let k = 0; k < 10; k++) {
      for (const paper of list) {
        inextensible(paper, dt);
        for (const h of paper.hinges) limitBend(h, dt);
      }
      this.separate();
      this.contact?.solve();
    }
    this.frames();
    if (this.contact?.alignManifold())
      for (let pass = 0; pass < 4; pass++) {
        for (const piece of list) inextensible(piece, dt);
        this.separate();
        this.contact.solve();
      }
    if (this.contact?.hasSurfaces)
      for (let pass = 0; pass < 5; pass++) {
        const start = this.contact.closeSurfaces(this, pass >= 3);
        if (start === this.contact.count) break;
        this.contact.solve(start);
      }
    for (const piece of list) {
      for (const h of piece.hinges) {
        const theta = curvature(h),
          elastic = theta - h.rest,
          y = h.stock.yield;
        if (Math.abs(elastic) > y)
          h.rest = stiffness(
            h.rest,
            clip(theta - Math.sign(elastic) * y, -h.stock.memory, h.stock.memory),
            dt * (h.b.layer === 'liner' ? 0.42 : 0.1),
          );
      }
    }
    this.contact?.finish(this, dt);
    this.settleOverlaps(dt);
    for (const { nodes } of list) for (const n of nodes) n.velocity.clampLength(0, speedLimit);
    this.adhesion(dt);
    this.peelCarton(dt);
  }

  peelCarton(dt) {
    for (const { nodes, printed } of this.pieces.values())
      if (printed)
        for (let i = 0; i < nodes.length; i++) {
          const n = nodes[i],
            b = n.boxBond;
          if (!b || (!n.pin && nodes[i - 1]?.boxBond && nodes[i + 1]?.boxBond)) continue;
          d.copy(b.reaction);
          if (n.pin) d.addScaledVector(u.copy(n.pin.target).sub(n.p), 180);
          const normal = d.dot(n.normal);
          const shear = d.addScaledVector(n.normal, -normal).length();
          const ratio = (Math.max(0, normal) + 0.38 * shear) / b.strength;
          b.fatigue = Math.max(0, b.fatigue + dt * (ratio > 1 ? Math.min(5, ratio - 0.8) : -2));
          if (b.fatigue > 0.015) {
            n.boxBond = null;
            n.boxRelease = b;
          }
        }
  }

  reconcileGrips(dt) {
    const [left, right] = this.grips;
    if (!left || !right) return;
    const grip = left.order > right.order ? left : right;
    const other = grip === left ? right : left;
    let excess = 0;
    for (let k = 0; k < 3; k++)
      for (const first of grip.pins)
        for (const second of other.pins) {
          if (!sameSheet(first.node, second.node)) continue;
          const rest = Math.abs(first.node.s - second.node.s);
          const span = d.subVectors(first.target, second.target).length();
          const correction = span - rest - 0.000018;
          if (correction <= 0) continue;
          if (!k) excess = Math.max(excess, correction);
          d.multiplyScalar(-correction / span);
          for (const pin of grip.pins) pin.target.add(d);
        }
    grip.overload = excess > 0.0024 ? grip.overload + dt : Math.max(0, grip.overload - dt);
    if (grip.overload > 0.12) this.release(grip.side, true);
  }

  frontHinge(node, layer) {
    return (
      node.piece.hinges.find((h) => h.b === node) ??
      node.piece.hinges.find((h) => (h.a === node || h.c === node) && h.b.layer === layer)
    );
  }

  peelCurvature(liner, hinge, loaded) {
    const rate = (h) => (Math.max(0, curvature(h)) * 2) / (h.l + h.r);
    let kappa = rate(hinge);
    if (loaded)
      for (const h of liner.piece.hinges) {
        if (h === hinge) continue;
        const weight = 1 - Math.abs(h.b.s - liner.s) / 0.028;
        if (weight > 0) kappa = Math.max(kappa, rate(h) * weight);
      }
    return kappa;
  }

  adhesion(dt) {
    const independentLabel = this.grips.some((g) => g?.node.layer === 'label' && !g.node.master);
    const independentLiner = this.grips.some((g) => g?.node.layer === 'liner' && !g.node.master);
    for (let i = this.bonds.length - 1; i >= 0; i--) {
      const b = this.bonds[i],
        { liner, label } = b;
      const piece = label.piece,
        at = piece.nodes.indexOf(label),
        prev = piece.nodes[at - 1],
        next = piece.nodes[at + 1];
      const front = !prev?.master || !next?.master;
      const separateGrips = independentLabel && independentLiner;
      if (!front || (label.pin && !separateGrips)) {
        b.force = 0;
        continue;
      }
      const flushCut = label.cutMate && liner.cutMate;
      const backingIndex = flushCut ? liner.piece.nodes.indexOf(liner) : -1;
      const backingTail =
        flushCut && (liner.piece.nodes[backingIndex - 1] ?? liner.piece.nodes[backingIndex + 1]);
      const h = !flushCut || (backingTail && !backingTail.master) ? this.frontHinge(liner, 'liner') : null;
      const kappa = !independentLabel && h ? this.peelCurvature(liner, h, independentLiner) : 0;
      const recovery = h
        ? (material.label.flex * Math.max(0, kappa - (independentLiner ? 13 : 28)) * 2) / (h.l + h.r)
        : 0;
      const load = b.reaction.dot(label.normal);
      const tension = Math.max(0, load, b.force || 0);
      const shear = d.copy(b.reaction).addScaledVector(label.normal, -load).length();
      const loadRatio = Math.max(recovery, separateGrips ? tension + 0.5 * shear : 0) / b.strength;
      b.fatigue = Math.max(0, b.fatigue + dt * (loadRatio > 1 ? Math.min(3, loadRatio - 0.65) : -3));
      b.force = 0;
      if (b.fatigue < 0.019) continue;
      this.bonds.splice(i, 1);
      label.master = liner.master = null;
      this.open.push({ label, liner, clear: false, touched: 0 });
    }
    for (let i = this.open.length - 1; i >= 0; i--) {
      const gap = this.open[i],
        { label, liner } = gap;
      if (label.master || liner.master) {
        this.open.splice(i, 1);
        continue;
      }
      const alignment = label.normal.dot(liner.normal);
      d.subVectors(label.p, liner.p);
      const distance = d.dot(liner.normal);
      if (distance > 0.0014) gap.clear = true;
      const approach = u.subVectors(label.velocity, liner.velocity).dot(liner.normal);
      const clearance = distance + this.sep * 0.5 * (alignment + 1) - 2 * this.radius;
      const tilt = Math.abs(label.width.dot(liner.normal)) * label.halfWidth;
      if (
        !gap.clear ||
        label.boxBond ||
        alignment < 0.985 ||
        clearance - tilt < -0.000055 ||
        clearance + tilt > 0.000075 ||
        d.lengthSq() > 0.00065 ** 2 ||
        approach > 0.003
      ) {
        gap.touched = 0;
        continue;
      }
      if (!gap.touched && approach > -0.0018 && !this.contact?.pressing(label, liner)) continue;
      gap.touched += dt;
      if (gap.touched < 0.058) continue;
      if (label.pin && liner.pin && label.pin.sideId !== liner.pin.sideId) continue;
      if (label.pin) liner.p.copy(label.p);
      else if (liner.pin) label.p.copy(liner.p);
      else (liner.p.lerp(label.p, 0.5), label.p.copy(liner.p));
      this.makeBond(liner, label, material.liner.tack);
      this.open.splice(i, 1);
    }
  }

  findOverlaps(pieces) {
    this.overlapCount = 0;
    const folded = pieces.filter(({ nodes }) =>
      nodes.some((node) => node.tangent.dot(nodes[0].tangent) < 0.24),
    );
    if (!this.open.length && pieces.length === 2 && !folded.length) return;
    const epoch = ++this.overlapEpoch;
    for (const source of pieces)
      for (const target of pieces) {
        const self = source === target;
        if (self && (!folded.includes(source) || (source.printed && source.nodes.every((n) => n.master))))
          continue;
        for (const node of source.nodes) {
          const counterpart = shared(node);
          for (const edge of target.edges) {
            const { a, b } = edge;
            if (counterpart === a || counterpart === b) continue;
            if (self ? Math.abs(node.s - (a.s + b.s) * 0.5) < 0.034 : node.master && a.master && b.master)
              continue;
            if (
              Math.abs(node.p.z - (a.p.z + b.p.z) * 0.5) > 0.054 ||
              Math.abs(node.p.x - (a.p.x + b.p.x) * 0.5) > 0.054 ||
              Math.abs(node.p.y - (a.p.y + b.p.y) * 0.5) > 0.076
            )
              continue;
            const geometry = (edge.surface ??= {
              now: [ribbonPlane(), ribbonPlane()],
              before: [ribbonPlane(), ribbonPlane()],
              epoch: -1,
            });
            if (geometry.epoch !== epoch) {
              geometry.epoch = epoch;
              const lb = (a.layer === 'label' ? 0.5 : -0.5) * this.sep;
              ribbonFaces(geometry.now, a, b, lb, false);
              ribbonFaces(geometry.before, a, b, lb, true);
            }
            const la = (node.layer === 'label' ? 0.5 : -0.5) * this.sep;
            for (const crosswise of crosswiseSamples) {
              const across = crosswise * node.halfWidth;
              stationPoint.copy(node.p).addScaledVector(node.width, across).addScaledVector(node.normal, la);
              pastPoint
                .copy(node.old)
                .addScaledVector(node.oldWidth, across)
                .addScaledVector(node.oldNormal, la);
              for (let i = 0; i < 2; i++) {
                const now = geometry.now[i],
                  before = geometry.before[i];
                if (!now.valid || !before.valid) continue;
                separation.subVectors(stationPoint, now.origin);
                const x = separation.dot(now.u),
                  y = separation.dot(now.v);
                if (x < -0.003 || y < -0.003 || x + y > 1.003) continue;
                const height = separation.dot(now.normal);
                currentUV.subVectors(pastPoint, before.origin);
                const old = currentUV.dot(before.normal);
                let sign = Math.abs(old) >= this.radius * 0.5 ? Math.sign(old) : Math.sign(height);
                if (old * height < 0) {
                  const fraction = old / (old - height);
                  const wx = (1 - fraction) * currentUV.dot(before.u) + fraction * x;
                  const wy = (1 - fraction) * currentUV.dot(before.v) + fraction * y;
                  if (wx < -0.003 || wy < -0.003 || wx + wy > 1.003) sign = Math.sign(height);
                }
                if (!sign || sign * height > 0.0011) continue;
                const s = clip(i === 0 ? x + y : x, 0, 1);
                let c = this.overlap[this.overlapCount++];
                if (!c) {
                  c = { n: new Vector3() };
                  this.overlap.push(c);
                }
                c.node = node;
                c.a = a;
                c.b = b;
                c.s = s;
                c.n.copy(now.normal).multiplyScalar(sign);
                c.separation =
                  c.n.dot(node.p) -
                  (1 - s) * c.n.dot(a.p) -
                  s * c.n.dot(b.p) +
                  this.radius * 2 -
                  sign * height;
                break;
              }
            }
          }
        }
      }
  }

  separate() {
    for (let i = 0; i < this.overlapCount; i++) {
      const { node, a, b, s, n, separation } = this.overlap[i];
      const t = 1 - s;
      const penetration = separation - n.dot(node.p) + t * n.dot(a.p) + s * n.dot(b.p);
      if (penetration <= 0) continue;
      const w = paperMass(node),
        wA = paperMass(a),
        wB = paperMass(b),
        total = w + t * t * wA + s * s * wB;
      if (!(total > 1e-10)) continue;
      const leverage = Math.max(w, t * wA, s * wB);
      const dl = Math.min(Math.min(penetration, 0.00045) / total, contactTravelLimit / leverage);
      movePaper(node, n, dl * w);
      movePaper(a, n, -dl * t * wA);
      movePaper(b, n, -dl * s * wB);
    }
  }

  settleOverlaps(dt) {
    for (let i = 0; i < this.overlapCount; i++) {
      const { node, a, b, s, n, separation } = this.overlap[i];
      const t = 1 - s;
      const gap = n.dot(node.p) - t * n.dot(a.p) - s * n.dot(b.p) - separation;
      const speed = n.dot(node.velocity) - t * n.dot(a.velocity) - s * n.dot(b.velocity);
      const closing = -speed - Math.max(0, gap) / dt;
      if (closing <= 0) continue;
      const w = paperMass(node),
        wa = t * paperMass(a),
        wb = s * paperMass(b);
      const weight = w + t * wa + s * wb;
      if (!(weight > 1e-10)) continue;
      const leverage = Math.max(w, wa, wb);
      const impulse = Math.min(closing / weight, contactTravelLimit / (dt * leverage));
      acceleratePaper(node, n, impulse * w);
      acceleratePaper(a, n, -impulse * wa);
      acceleratePaper(b, n, -impulse * wb);
    }
  }

  paste(n, body, pressure, dt, surfaceNormal, surfaceDepth) {
    if (n.layer !== 'label' || n.master || n.boxRelease || pressure < 0) return;
    if (!n.boxBond && !n.pin && surfaceNormal) {
      const bond = attachment(n, body.translation(), body.rotation());
      const inv = q.copy(body.rotation()).conjugate();
      bond.normal = surfaceNormal.clone().applyQuaternion(inv);
      const standOff = this.radius - 0.5 * this.sep;
      bond.offset.copy(n.p).addScaledVector(surfaceNormal, surfaceDepth + standOff - n.p.dot(surfaceNormal));
      bond.offset.sub(body.translation()).applyQuaternion(inv);
      bond.forward.copy(n.tangent).addScaledVector(surfaceNormal, -n.tangent.dot(surfaceNormal)).normalize();
      bond.side.crossVectors(surfaceNormal, bond.forward).normalize().applyQuaternion(inv);
      bond.forward.applyQuaternion(inv);
      n.boxBond = { body, ...bond, strength: material.carton.tack, reaction: new Vector3(), fatigue: 0 };
    }
    if (n.boxBond) this.press(n.boxBond, pressure, material.carton, dt);
  }

  press(bond, pressure, stock, dt) {
    const target = stock.tack + (stock.pressed - stock.tack) * clip(pressure / stock.wetOut, 0, 1);
    bond.strength = stiffness(bond.strength, Math.max(bond.strength, target), dt);
  }

  views() {
    return [...this.pieces.values()];
  }

  cutSections(sections) {
    const cuts = [...sections].sort(([a], [b]) => Number(b.printed) - Number(a.printed));
    for (const [piece, s] of cuts) {
      if (this.pieces.get(piece.id) !== piece) continue;
      const bond = this.cutBond(piece, s);
      const partner = bond && (piece.printed ? bond.liner : bond.label).piece;
      const first = this.cutStation(piece, s);
      if (partner && s > partner.nodes[0].s && s < partner.nodes.at(-1).s) {
        const second = this.cutStation(partner, s);
        if (!first.master && !second.master) {
          const liner = piece.printed ? second : first,
            label = piece.printed ? first : second;
          label.p.copy(liner.p);
          this.makeBond(liner, label, bond.strength);
        }
        this.split(partner, partner.nodes.indexOf(second));
      }
      this.split(piece, piece.nodes.indexOf(first));
    }
  }

  cutBond(piece, s) {
    const end = piece.nodes.findIndex((n) => n.s >= s - 1e-8);
    if (end < 0) return null;
    const right = piece.nodes[end],
      left = piece.nodes[end - 1];
    if (Math.abs(s - right.s) < 1e-8) return right.master;
    const mate = shared(right);
    return mate && left && shared(left)?.piece === mate.piece ? right.master : null;
  }

  cutStation(piece, s) {
    const i = piece.nodes.findIndex((n) => n.s >= s - 1e-8);
    const a = piece.nodes[i - 1],
      b = piece.nodes[i];
    if (!a || Math.abs(b.s - s) < 1e-8) return b;
    const t = (s - a.s) / (b.s - a.s);
    const n = station(0, 0, 0, s, a.layer, a.halfWidth);
    for (const key of [
      'p',
      'old',
      'velocity',
      'width',
      'nextWidth',
      'normal',
      'tangent',
      'oldWidth',
      'oldNormal',
      'oldTangent',
    ]) {
      n[key].lerpVectors(a[key], b[key], t);
      if (key !== 'p' && key !== 'old' && key !== 'velocity') n[key].normalize();
    }
    n.piece = piece;
    n.w = Math.max(a.invMass, b.invMass);
    piece.nodes.splice(i, 0, n);
    return n;
  }

  split(piece, i) {
    const n = piece.nodes[i];
    if (!n || i < 1 || i >= piece.nodes.length - 1) return;
    const { x, y, z } = n.p;
    const copy = station(x - n.s, y, z, n.s, n.layer, n.halfWidth);
    copy.w = n.w || n.invMass;
    n.cutMate = copy;
    copy.cutMate = n;
    for (const key of [
      'velocity',
      'width',
      'nextWidth',
      'normal',
      'tangent',
      'old',
      'oldWidth',
      'oldNormal',
      'oldTangent',
    ])
      copy[key].copy(n[key]);
    const first = this.addPiece(piece.printed, piece.nodes.slice(0, i + 1), piece.id);
    const second = this.addPiece(piece.printed, [copy, ...piece.nodes.slice(i + 1)]);
    for (const part of [first, second])
      for (const h of part.hinges) {
        h.rest = piece.hinges.find((old) => old.b === h.b)?.rest ?? 0;
      }
    const counterpart = shared(n)?.cutMate;
    if (counterpart && !counterpart.master) {
      if (piece.printed) this.makeBond(counterpart, copy, n.master.strength);
      else this.makeBond(copy, counterpart, n.master.strength);
    }
    this.revision++;
  }

  dispose() {
    for (let side = 0; side < this.grips.length; side++) this.release(side);
  }
}
