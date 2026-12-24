import { Matrix3, Vector3 } from 'three';

const gateStart = 0.002;
const gateRelease = 0.0045;
const gatePeak = 16;
const slidingFriction = 4;
const contactStiffness = 6000;
const seatTolerance = 0.0015;
const captureTolerance = 0.00045;

function rotationOf(out, matrix, body) {
  const i = body * 9;
  return out.set(
    matrix[i],
    matrix[i + 1],
    matrix[i + 2],
    matrix[i + 3],
    matrix[i + 4],
    matrix[i + 5],
    matrix[i + 6],
    matrix[i + 7],
    matrix[i + 8],
  );
}

class StripContact {
  constructor(meta) {
    this.meta = meta;
    this.bodies = [meta.strip, ...meta.plugs.map(({ body }) => body)];
    this.powered = false;
    this.stripRotation = new Matrix3();
    this.inverseRotation = new Matrix3();
    this.plugRotation = new Matrix3();
    this.normal = new Vector3();
    this.origin = new Vector3();
    this.face = new Vector3();
    this.pin = new Vector3();
    this.pinAxis = new Vector3();
    this.keyAxis = new Vector3();
    this.world = new Vector3();
    this.lever = new Vector3();
    this.torque = new Vector3();
    this.outlets = meta.outlets.map(() =>
      meta.rows.map(() => ({
        body: -1,
        depth: 0,
        open: false,
        seated: false,
        force: 0,
        slipDepth: 0,
      })),
    );
  }

  align(data, plug) {
    const { body, row } = plug;
    this.face
      .fromArray(data.xpos, body * 3)
      .sub(this.origin)
      .applyMatrix3(this.inverseRotation);
    rotationOf(this.plugRotation, data.xmat, body).premultiply(this.inverseRotation);
    this.pinAxis.set(0, 0, 1).applyMatrix3(this.plugRotation);
    this.keyAxis.set(1, 0, 0).applyMatrix3(this.plugRotation);
    return this.pinAxis.z > 0.975 && (row === 0 ? Math.abs(this.keyAxis.x) : this.keyAxis.x) > 0.992;
  }

  insertion(plug, outlet) {
    const { face, rows } = this.meta;
    const { y: row, pins } = rows[plug.row];
    const direction = this.keyAxis.x < 0 ? -1 : 1;
    let depth = Infinity;
    for (const [x, y, angle, length] of pins) {
      this.pin.set(x, y, 0).applyMatrix3(this.plugRotation).add(this.face);
      const distance = (this.pin.z - face) / this.pinAxis.z;
      const dx = this.pin.x - distance * this.pinAxis.x - outlet.x - direction * x;
      const dy = this.pin.y - distance * this.pinAxis.y - row - direction * y;
      const a = (angle * Math.PI) / 180;
      if (
        distance < -seatTolerance ||
        Math.abs(dx * Math.cos(a) + dy * Math.sin(a)) > captureTolerance ||
        Math.abs(-dx * Math.sin(a) + dy * Math.cos(a)) > 0.001
      )
        return null;
      depth = Math.min(depth, length - distance);
    }
    return depth;
  }

  sample(runtime, dt) {
    const { data } = runtime;
    const { strip, outlets, plugs, face, rocker, switchTravel } = this.meta;
    const angle = data.qpos[rocker];
    if (Math.abs(angle) >= switchTravel * 0.2) this.powered = angle < 0;
    rotationOf(this.stripRotation, data.xmat, strip);
    this.inverseRotation.copy(this.stripRotation).transpose();
    this.normal.set(0, 0, 1).applyMatrix3(this.stripRotation);
    this.origin.fromArray(data.xpos, strip * 3);
    for (const plug of plugs) {
      plug.slot = -1;
      if (!this.align(data, plug) || Math.abs(this.face.z - face) > 0.025) continue;
      for (let i = 0; i < outlets.length; i++) {
        if (Math.abs(this.face.x - outlets[i].x) > 0.005) continue;
        const depth = this.insertion(plug, outlets[i]);
        if (depth === null || depth <= 0) continue;
        plug.slot = i;
        plug.depth = depth;
        plug.seated = this.face.z - face < seatTolerance;
        break;
      }
    }
    for (let i = 0; i < outlets.length; i++)
      for (let row = 0; row < this.meta.rows.length; row++) {
        const state = this.outlets[i][row];
        const plug = plugs.find((item) => item.slot === i && item.row === row);
        if (!plug) {
          state.body = -1;
          state.depth = state.force = 0;
          state.open = state.seated = false;
          continue;
        }
        const continuous = state.body === plug.body;
        const wasOpen = continuous && state.open;
        const speed = continuous && dt ? (plug.depth - state.depth) / dt : 0;
        state.open = wasOpen || plug.depth >= gateRelease;
        state.body = plug.body;
        state.depth = plug.depth;
        state.seated = state.open && plug.seated;
        if (state.open) {
          if (!wasOpen) state.slipDepth = gateRelease - slidingFriction / contactStiffness;
          const elasticForce = contactStiffness * (plug.depth - state.slipDepth);
          state.force = Math.max(-slidingFriction, Math.min(slidingFriction, elasticForce));
          state.slipDepth = plug.depth - state.force / contactStiffness;
        } else {
          const travel = Math.max(0, plug.depth - gateStart) / (gateRelease - gateStart);
          state.force = gatePeak * travel ** 1.5 + Math.max(0, speed) * 26 * Math.min(1, travel * 2);
        }
      }
  }

  wrench(data, body, point, force) {
    const offset = body * 6;
    this.lever.copy(point).sub(this.torque.fromArray(data.xipos, body * 3));
    this.torque.crossVectors(this.lever, this.normal).multiplyScalar(force);
    const applied = data.xfrc_applied;
    applied[offset] += this.normal.x * force;
    applied[offset + 1] += this.normal.y * force;
    applied[offset + 2] += this.normal.z * force;
    applied[offset + 3] += this.torque.x;
    applied[offset + 4] += this.torque.y;
    applied[offset + 5] += this.torque.z;
  }

  apply({ data, model }) {
    const { strip, outlets, travel, face, rows } = this.meta;
    const applied = data.xfrc_applied;
    for (const body of this.bodies) applied.fill(0, body * 6, body * 6 + 6);
    this.origin.fromArray(data.xpos, strip * 3);
    for (let i = 0; i < outlets.length; i++)
      for (let row = 0; row < rows.length; row++) {
        const state = this.outlets[i][row];
        const shutter = outlets[i].shutters[row];
        data.qfrc_applied[shutter] = state.open ? model.jnt_stiffness[model.dof_jntid[shutter]] * travel : 0;
        if (!state.force) continue;
        this.world.set(outlets[i].x, rows[row].y, face).applyMatrix3(this.stripRotation).add(this.origin);
        this.wrench(data, state.body, this.world, state.force);
        this.wrench(data, strip, this.world, -state.force);
      }
  }
}

export function initialize(runtime) {
  runtime.stripContact = new StripContact(runtime.meta.plug_insertion);
}

export function resetAfter(runtime) {
  const contact = runtime.stripContact;
  for (const outlet of contact.outlets) for (const row of outlet) row.body = -1;
  contact.sample(runtime, 0);
  contact.apply(runtime);
}

export function beforeStep(runtime) {
  runtime.stripContact.apply(runtime);
}

export function step(runtime) {
  runtime.stripContact.sample(runtime, runtime.meta.dt);
}

export function status(runtime, result) {
  const { stripContact: contact } = runtime;
  result.plugInsertion = {
    powered: contact.powered,
    lamp: contact.meta.lamp,
    outlets: contact.outlets.map((outlet) => outlet.findIndex((row) => row.seated)),
  };
}

export function transfer(source, target) {
  resetAfter(target);
}
