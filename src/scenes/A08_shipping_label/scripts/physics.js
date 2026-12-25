import { handClosure } from '@lite/teleop/hand-skills.js';
import { Quaternion, Vector3 } from 'three';
import { BarcodeScanner } from '@lite/shared/barcode/scanner.js';
import { decodeScan } from './barcode.js';
import { ScissorGrip } from './scissors.js';
import { ScissorCut } from './scissor-cut.js';
import { PaperContact } from './paper-contact.js';
import { PaperStack } from './paper.js';

export const catchUp = true;

const local = new Vector3(),
  axis = new Vector3(),
  scratch = new Vector3(),
  scissorsOrigin = new Vector3();
const orientation = new Quaternion();
const bodyOrigin = [0, 0, 0];

function worldPoint(body, value, runtime, out) {
  const { data } = runtime,
    q = data.xquat,
    off = body * 4,
    p = data.xpos,
    i = body * 3;
  orientation.set(q[off + 1], q[off + 2], q[off + 3], q[off]);
  return out
    .fromArray(value)
    .applyQuaternion(orientation)
    .add(scratch.set(p[i], p[i + 1], p[i + 2]));
}

class FingerPad {
  constructor({ model }, id) {
    this.id = id;
    this.center = new Vector3();
    this.matrix = new Float64Array(9);
    const mid = model.geom_dataid[id],
      first = model.mesh_vertadr[mid],
      count = model.mesh_vertnum[mid];
    this.vertices = model.mesh_vert.slice(first * 3, (first + count) * 3);
  }

  update({ data }) {
    this.center.fromArray(data.geom_xpos, this.id * 3);
    this.matrix.set(data.geom_xmat.subarray(this.id * 9, this.id * 9 + 9));
  }

  inverse(p, out) {
    const m = this.matrix,
      { x, y, z } = p;
    return out.set(
      m[0] * x + m[3] * y + m[6] * z,
      m[1] * x + m[4] * y + m[7] * z,
      m[2] * x + m[5] * y + m[8] * z,
    );
  }

  support(direction) {
    this.inverse(direction, local);
    const v = this.vertices;
    let d = -Infinity;
    for (let i = 0; i < v.length; i += 3)
      d = Math.max(d, v[i] * local.x + v[i + 1] * local.y + v[i + 2] * local.z);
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
    this.scissorGrip = new ScissorGrip(runtime);
    this.scissorCut = new ScissorCut(this.meta);
    this.inspectCut = (paper) => {
      const { runtime, meta } = this;
      worldPoint(meta.scissors, bodyOrigin, runtime, scissorsOrigin);
      this.scissorCut.step(paper, runtime.data.qpos[meta.hinge], scissorsOrigin, orientation);
    };
    for (const [side, [a]] of runtime.meta.hand_a.entries()) {
      if (!(runtime.meta.gripperSides?.[side] ?? runtime.meta.grippers)) continue;
      model.actuator_gainprm[a * 10] = 2.4;
      model.actuator_biasprm[a * 10 + 1] = -2.4;
      model.actuator_biasprm[a * 10 + 2] = -0.045;
      model.dof_damping[model.jnt_dofadr[model.actuator_trnid[a * 2]]] = 0.045;
    }
    this.scanner = new BarcodeScanner(this.meta, model, decodeScan);
  }

  reset() {
    this.scissorGrip.reset();
    this.paperContact.reset();
    this.paper?.dispose();
    this.paper = new PaperStack(this.meta.paper, this.paperContact);
    this.layout++;
    this.scissorCut.reset();
    this.scanner.reset();
  }

  step() {
    this.stepScissors();
    this.paperContact.update();
    const { runtime, scissorGrip } = this;
    this.paperContact.grip(this.paper, runtime.hands);
    const carried = !!scissorGrip.grip?.carried;
    if (!carried) this.scissorCut.reset();
    this.paper.step(runtime.meta.dt, carried ? this.inspectCut : undefined);
  }

  stepScissors() {
    if (!this.scissorGrip.grip && this.runtime.hands.every((values) => handClosure(values) < 0.14)) {
      this.scissorGrip.relax();
      return;
    }
    for (let side = 0; side < this.tips.length; side++) {
      const [a, b] = this.tips[side],
        pinch = this.pinches[side];
      a.update(this.runtime);
      b.update(this.runtime);
      pinch.axis.subVectors(b.center, a.center);
      const spacing = pinch.axis.length();
      pinch.axis.divideScalar(spacing);
      const ra = a.support(pinch.axis),
        rb = b.support(axis.copy(pinch.axis).negate());
      pinch.center
        .copy(a.center)
        .lerp(b.center, 0.5)
        .addScaledVector(pinch.axis, (ra - rb) * 0.5);
      pinch.gap = spacing - ra - rb;
    }
    this.scissorGrip.step(this.pinches);
  }
}

export function initialize(runtime) {
  runtime.shipping = new Workcell(runtime);
}
export function reset(runtime) {
  runtime.shipping.reset();
}
export function resetMotion(runtime) {
  const s = runtime.shipping;
  s.paper.dispose();
  s.paper.slipped.fill(false);
  s.scissorGrip.reset();
  s.scissorCut.reset();
  s.paperContact.reset();
  s.paperContact.update();
  s.scanner.time = NaN;
}
export function resetAfter(runtime) {
  runtime.shipping.paperContact.update();
}
export function step(runtime) {
  runtime.shipping.step();
}
export function snapshot(runtime, _, buffers) {
  const s = runtime.shipping,
    { paper, scanner } = s;
  paper.update();
  const pieces = paper.views();
  scanner.update(runtime, () => scanner.projectPaper(pieces, paper.radius));
  const revision = `${s.layout}:${paper.revision}`;
  const includeMesh = runtime.recording || buffers?.sceneRevision !== revision;
  return {
    shipping: {
      revision,
      bonds: paper.bonds.length,
      cartonBonds: pieces.reduce((count, { nodes }) => count + nodes.filter((n) => n.boxBond).length, 0),
      holds: paper.grips.map((g) => g && [g.node.layer, g.node.s]),
      pieces: pieces.map(({ id, printed, positions, normals, index, uv, meshVersion }) => ({
        id,
        positions,
        normals,
        ...(includeMesh ? { printed, index, uv, radius: paper.radius, meshVersion } : {}),
      })),
      active: scanner.active,
      code: scanner.code,
      laser: scanner.fan.subarray(0, scanner.laserCount * 6),
      spring: runtime.data.qpos[s.meta.hinge],
      scissorRelease: s.scissorGrip.releaseReason,
      springGeom: s.meta.spring,
      springEnds: s.meta.scissorSpring,
      scissors: s.scissorGrip.grip
        ? [
            s.scissorGrip.grip.side,
            s.scissorGrip.grip.carried,
            s.scissorGrip.grip.load,
            s.scissorGrip.grip.pull,
          ]
        : null,
    },
  };
}
export function dispose(runtime) {
  runtime.shipping?.scanner.dispose();
  runtime.shipping?.scissorGrip.dispose();
  runtime.shipping?.paper?.dispose();
}

export const sceneRevision = (status) => status.shipping?.revision;

export function transfer({ shipping: before }, { shipping: after }) {
  before.paper.dispose();
  [before.paper, after.paper] = [after.paper, before.paper];
  after.paper.contact = after.paperContact;
  after.paperContact.update();
  after.layout = before.layout;
  after.scanner.code = before.scanner.code;
}

export const supportsTool = (instance) => instance.robot === 'semi_lv1';

export function bind(meta, indices, tools, scoped) {
  const refs = meta.bindings.shipping;
  const { scissorPads, scissorSeats } = refs;
  refs.fingers = tools.flatMap((tool) => tool.fingers(true));
  refs.scissorPads = tools.flatMap((tool, i) =>
    tool.end_effector === 'gripper'
      ? scoped(scissorPads, tool.id)
      : refs.fingers.slice(2 * i, 2 * i + 2).map((pair) => pair.map((ids) => ids.at(-1))),
  );
  refs.scissorSeats = tools.flatMap((tool) => scoped(scissorSeats, tool.id));
}
