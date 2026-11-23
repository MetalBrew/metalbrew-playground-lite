import { Quaternion, Ray, Triangle, Vector3 } from 'three';
import { decodeScan } from './barcode.js';
import { ScissorGrip } from './scissors.js';
import { ScissorCut } from './scissor-cut.js';
import { PaperContact } from './paper-contact.js';
import { PaperStack } from './paper.js';

export const catchUp = true;

const near = new Vector3(), normal = new Vector3(), local = new Vector3(), axis = new Vector3(), scratch = new Vector3();
const orientation = new Quaternion(), triangle = new Triangle(), ray = new Ray();
const fanCount = 49, maxRange = .54;
const aPoint = new Vector3(), bPoint = new Vector3(), cPoint = new Vector3(), scissorsOrigin = new Vector3();
const bodyOrigin = [0, 0, 0];
const directions = Array.from({ length: fanCount }, (_, i) => Math.tan((i / (fanCount - 1) - .5) * .78));

function worldPoint(body, value, runtime, out) {
  const { data } = runtime, q = data.xquat, off = body * 4, p = data.xpos, i = body * 3;
  orientation.set(q[off + 1], q[off + 2], q[off + 3], q[off]);
  return out.fromArray(value).applyQuaternion(orientation).add(scratch.set(p[i], p[i + 1], p[i + 2]));
}

class FingerPad {
  constructor({ model }, id) {
    this.id = id;
    this.center = new Vector3();
    this.matrix = new Float64Array(9);
    const mid = model.geom_dataid[id], first = model.mesh_vertadr[mid], count = model.mesh_vertnum[mid];
    this.vertices = model.mesh_vert.slice(first * 3, (first + count) * 3);
  }

  update({ data }) {
    this.center.fromArray(data.geom_xpos, this.id * 3);
    this.matrix.set(data.geom_xmat.subarray(this.id * 9, this.id * 9 + 9));
  }

  inverse(p, out) {
    const m = this.matrix, { x, y, z } = p;
    return out.set(m[0] * x + m[3] * y + m[6] * z, m[1] * x + m[4] * y + m[7] * z, m[2] * x + m[5] * y + m[8] * z);
  }

  support(direction) {
    this.inverse(direction, local);
    const v = this.vertices;
    let d = -Infinity;
    for (let i = 0; i < v.length; i += 3) d = Math.max(d, v[i] * local.x + v[i + 1] * local.y + v[i + 2] * local.z);
    return d;
  }
}

class Workcell {
  constructor(runtime) {
    this.runtime = runtime;
    this.meta = runtime.meta.shipping;
    const { model } = runtime;
    this.paperContact = new PaperContact(runtime);
    this.layout = 0;
    this.tips = this.meta.fingers.map((pair) => pair.map((ids) => new FingerPad(runtime, ids.at(-1))));
    this.pinches = this.tips.map(() => ({ center: new Vector3(), axis: new Vector3() }));
    this.fingers = this.meta.fingers.map((pair) => pair.map((ids) => new Set(ids)));
    this.scissorGrip = new ScissorGrip(runtime);
    this.scissorCut = new ScissorCut(this.meta);
    this.inspectCut = paper => {
      const { runtime, meta } = this;
      worldPoint(meta.scissors, bodyOrigin, runtime, scissorsOrigin);
      this.scissorCut.step(paper, runtime.data.qpos[meta.hinge], scissorsOrigin, orientation, true, true);
    };
    for (const [a] of runtime.meta.hand_a) {
      model.actuator_gainprm[a * 10] = 2.4;
      model.actuator_biasprm[a * 10 + 1] = -2.4;
      model.actuator_biasprm[a * 10 + 2] = -.045;
      model.dof_damping[model.jnt_dofadr[model.actuator_trnid[a * 2]]] = .045;
    }
    this.hit = new self.mj.IntBuffer(1);
    this.hitNormal = new self.mj.DoubleBuffer(3);
    this.rayGroups = [1, 1, 1, 1, 0, 0];
    this.scannerGeoms = new Set(this.meta.scannerGeoms);
    this.fan = new Float32Array(fanCount * 6);
  }

  reset() {
    this.scissorGrip.reset();
    this.paperContact.reset();
    this.paper?.dispose();
    this.paper = new PaperStack(this.meta.paper, this.paperContact);
    this.layout++;
    this.scissorCut.reset();
    this.code = null; this.scanning = false; this.laserCount = 0; this.readCandidate = null; this.readCount = 0;
    this.scanTime = 0;
  }

  step() {
    this.stepScissors();
    this.paperContact.clearLoads();
    this.paperContact.update();
    const { runtime, scissorGrip } = this;
    this.paperContact.grip(this.paper, runtime.hands);
    const carried = !!scissorGrip.grip?.carried;
    if (!carried && this.scissorCut.last) this.scissorCut.reset();
    this.paper.step(runtime.meta.dt, carried ? this.inspectCut : undefined);
    if (carried) this.scissorCut.finish(this.paper);
  }

  stepScissors() {
    if (!this.scissorGrip.grip && this.runtime.hands.every(([value]) => value < .14)) {
      this.scissorGrip.relax();
      return;
    }
    for (let side = 0; side < this.tips.length; side++) {
      const [a, b] = this.tips[side], pinch = this.pinches[side];
      a.update(this.runtime); b.update(this.runtime);
      pinch.axis.subVectors(b.center, a.center).normalize();
      const ra = a.support(pinch.axis), rb = b.support(axis.copy(pinch.axis).negate());
      pinch.center.copy(a.center).lerp(b.center, .5).addScaledVector(pinch.axis, (ra - rb) * .5);
    }
    this.scissorGrip.step(this.pinches);
  }

  scan() {
    const { runtime, meta } = this, { data } = runtime;
    this.laserCount = 0;
    const h = meta.scanner * 3;
    const home = meta.scannerHome;
    const lifted = data.xpos[h + 2] > home[2] + .027 || Math.hypot(data.xpos[h] - home[0], data.xpos[h + 1] - home[1]) > .035;
    const contact = [[0, 0], [0, 0]];
    const contacts = data.contact;
    if (lifted) for (let i = 0; i < data.ncon; i++) {
      const c = contacts.get(i), { geom1: a, geom2: b } = c;
      if (this.scannerGeoms.has(a) || this.scannerGeoms.has(b)) {
        const g = this.scannerGeoms.has(a) ? b : a;
        this.fingers.forEach((pair, i) => pair.forEach((ids, j) => { if (ids.has(g)) contact[i][j] = 1; }));
      }
      c.delete();
    }
    contacts.delete();
    this.scanning = lifted && contact.some((c, side) => c[0] && c[1] && runtime.hands[side][0] > .25);
    if (!this.scanning) { this.readCandidate = null; this.readCount = 0; return; }
    const origin = worldPoint(meta.scanner, [0, -.0335, .103], runtime, new Vector3());
    const forward = new Vector3(0, -1, -.065).applyQuaternion(orientation).normalize();
    const right = new Vector3(1, 0, 0).applyQuaternion(orientation);
    const from = origin.toArray();
    this.paper.update();
    const paperViews = this.paper.views();
    let last = null, sequence = [], code = null;
    for (const offset of directions) {
      ray.set(origin, axis.copy(forward).addScaledVector(right, offset).normalize());
      const dist = self.mj.mj_ray(runtime.model, data, from, ray.direction.toArray(), this.rayGroups, true, meta.scanner, this.hit, this.hitNormal);
      let hit = dist > .003 && dist <= maxRange ? { t: dist, surface: this.hit.GetView()[0], normal: new Vector3().fromArray(this.hitNormal.GetView()) } : null;
      for (const piece of paperViews) {
        const { positions, index, uv } = piece;
        for (let i = 0; i < index.length; i += 3) {
          const a = index[i], b = index[i + 1], c = index[i + 2];
          aPoint.fromArray(positions, a * 3); bPoint.fromArray(positions, b * 3); cPoint.fromArray(positions, c * 3);
          const position = ray.intersectTriangle(aPoint, bPoint, cPoint, false, near);
          if (!position) continue;
          const t = near.distanceTo(origin);
          if (t < .003 || t > (hit?.t ?? maxRange)) continue;
          triangle.set(aPoint, bPoint, cPoint).getBarycoord(near, local);
          triangle.getNormal(normal);
          const coordinates = piece.printed && normal.dot(ray.direction) < -.13 ? [0, 1].map((j) => uv[a * 2 + j] * local.x + uv[b * 2 + j] * local.y + uv[c * 2 + j] * local.z) : null;
          if (normal.dot(ray.direction) > 0) normal.negate();
          hit = { t, uv: coordinates, surface: piece, normal: normal.clone() };
        }
      }
      if (hit) hit.point = ray.at(hit.t, new Vector3()).addScaledVector(hit.normal, .00065);
      const continuous = last && hit && Math.abs(last.t - hit.t) < .04 && last.point.distanceTo(hit.point) < .036;
      if (continuous) {
        last.point.toArray(this.fan, this.laserCount * 6); hit.point.toArray(this.fan, this.laserCount * 6 + 3);
        this.laserCount++;
      }
      if (!continuous || last.surface !== hit.surface || !hit.uv) {
        code ??= decodeScan(sequence);
        sequence = [];
      }
      if (hit?.uv) sequence.push(hit.uv);
      last = hit;
    }
    code ??= decodeScan(sequence);
    this.readCount = code && code === this.readCandidate ? this.readCount + 1 : 0;
    this.readCandidate = code;
    if (this.readCount >= 1) this.code = code;
  }
}

export function initialize(runtime) { runtime.shipping = new Workcell(runtime); }
export function reset(runtime) { runtime.shipping.reset(); }
export function resetMotion(runtime) {
  const s = runtime.shipping;
  s.paper.dispose();
  s.paper.slipped.fill(false);
  s.scissorGrip.reset();
  s.scissorCut.reset();
  s.paperContact.reset();
  s.paperContact.update();
}
export function resetAfter(runtime) { runtime.shipping.paperContact.update(); }
export function step(runtime) { runtime.shipping.step(); }
export function constrain(runtime, velocity, position) {
  return runtime.shipping.paperContact.constrain(runtime.shipping.paper, velocity, position);
}
export function afterSteps(runtime) {
  const world = runtime.shipping;
  if (runtime.data.time + 1e-8 < world.scanTime) return;
  world.scanTime = runtime.data.time + .055;
  world.scan();
}
export function snapshot(runtime, _, buffers) {
  const s = runtime.shipping, { paper } = s;
  paper.update();
  const revision = `${s.layout}:${paper.revision}`;
  return { shipping: {
    revision, bonds: paper.bonds.length, cartonBonds: [...paper.pieces.values()].reduce((count, { nodes }) => count + nodes.filter(n => n.boxBond).length, 0),
    holds: paper.grips.map(g => g && [g.node.layer, g.node.s]),
    pieces: paper.views().map(({ id, printed, positions, normals, index, uv, meshVersion }) => ({
      id, positions, normals, ...(buffers?.sceneRevision === revision ? {} : { printed, index, uv, radius: paper.radius, meshVersion }),
    })),
    active: s.scanning, code: s.code, laser: s.fan.subarray(0, s.laserCount * 6),
    spring: runtime.data.qpos[s.meta.hinge], scissorRelease: s.scissorGrip.releaseReason, springGeom: s.meta.spring, springEnds: s.meta.scissorSpring,
    scissors: s.scissorGrip.grip ? [s.scissorGrip.grip.side, s.scissorGrip.grip.carried, s.scissorGrip.grip.load, s.scissorGrip.grip.pull] : null,
  } };
}
export function dispose(runtime) {
  runtime.shipping?.hit.delete();
  runtime.shipping?.hitNormal.delete();
  runtime.shipping?.scissorGrip.dispose();
  runtime.shipping?.paperContact.dispose();
  runtime.shipping?.paper?.dispose();
}
