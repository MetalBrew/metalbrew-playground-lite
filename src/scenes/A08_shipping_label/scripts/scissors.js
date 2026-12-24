import { handClosure } from '@lite/teleop/hand-skills.js';
import { Matrix4, Quaternion, Vector3 } from 'three';

const rootPosition = new Vector3(),
  wristPosition = new Vector3(),
  anchor = new Vector3(),
  station = new Vector3();
const bodyQ = new Quaternion(),
  wristQ = new Quaternion(),
  twist = new Quaternion(),
  relative = new Quaternion(),
  align = new Quaternion();
const force = new Vector3(),
  contactAxis = new Vector3(),
  gripAxis = new Vector3(),
  handleAxis = new Vector3();
const forward = new Vector3(),
  bladeNormal = new Vector3(),
  basis = new Matrix4();
const x = new Vector3(1, 0, 0),
  z = new Vector3(0, 0, 1);
const toRadians = Math.PI / 180;
const approachTime = 0.016,
  approachRotation = 0.035;
const pickupGrace = 0.085;

function readQuat(out, data, body) {
  const q = data.xquat,
    o = body * 4;
  return out.set(q[o + 1], q[o + 2], q[o + 3], q[o]);
}

export class ScissorGrip {
  constructor(runtime) {
    this.runtime = runtime;
    this.meta = runtime.meta.shipping;
    this.contacts = this.meta.scissorPads.map((pair) => pair.map(() => new Float64Array(2)));
    this.recentContacts = this.contacts.map((pair) => pair.map(() => new Float64Array(2)));
    this.padLoads = new Map();
    this.meta.scissorPads.forEach((pair, side) =>
      pair.forEach((id, finger) => {
        const loads = this.contacts[side][finger];
        this.padLoads.set(id, loads);
        this.padLoads.set(this.meta.fingers[side][finger].at(-1), loads);
      }),
    );
    this.grippers = this.meta.fingers.map(
      (pair, side) => new Set([...pair.flat(), ...this.meta.scissorPads[side]]),
    );
    this.handles = new Set(this.meta.scissorHandles);
    this.surfaces = new Set([...this.meta.paperSupport, this.meta.carton]);
    this.tools = new Set(this.meta.paperTools);
    this.externalForce = new Vector3();
    this.releaseReason = null;
    [this.ready, this.open] = this.meta.scissorAngles.map((degrees) => degrees * toRadians);
    this.buffer = new self.mj.DoubleBuffer(6);
    this.seatStride = runtime.model.eq_data.length / runtime.model.neq;
  }

  reset() {
    this.grip = null;
    this.releaseReason = null;
    this.sampleTime = -Infinity;
    for (const pair of this.recentContacts) for (const loads of pair) loads.fill(0);
    for (const seat of this.meta.scissorSeats) this.clearSeat(seat);
    this.runtime.model.qpos_spring[this.meta.hinge] = this.ready;
  }

  clearSeat(seat) {
    const { data, model } = this.runtime;
    data.eq_active[seat] = 0;
    model.eq_data[seat * this.seatStride + 10] = approachRotation;
    model.eq_solref[seat * 2] = approachTime;
  }

  relax() {
    const { model, meta } = this.runtime,
      { hinge } = this.meta;
    model.qpos_spring[hinge] = Math.max(this.ready, model.qpos_spring[hinge] - meta.dt * 7);
  }

  sample() {
    const { data, model } = this.runtime;
    handleAxis
      .copy(x)
      .applyAxisAngle(z, -0.5 * data.qpos[this.meta.hinge])
      .applyQuaternion(readQuat(bodyQ, data, this.meta.scissors));
    for (const pair of this.contacts) for (const loads of pair) loads.fill(0);
    this.supported = false;
    const external = this.externalForce.set(0, 0, 0),
      grip = this.grip;
    if (grip?.carried) {
      const applied = data.xfrc_applied;
      external.fromArray(applied, this.meta.scissors * 6).add(force.fromArray(applied, this.meta.jaw * 6));
    }
    const list = data.contact;
    for (let i = 0; i < data.ncon; i++) {
      const c = list.get(i),
        { geom1, geom2 } = c;
      if (c.dist < 0.00025) {
        const tool = this.tools.has(geom1) ? geom1 : this.tools.has(geom2) ? geom2 : -1;
        const other = tool === geom1 ? geom2 : geom1;
        const sign = tool === geom2 ? 1 : -1;
        if (grip?.carried && tool >= 0 && !this.grippers[grip.side].has(other) && !this.tools.has(other)) {
          self.mj.mj_contactForce(model, data, i, this.buffer);
          const f = this.buffer.GetView(),
            m = c.frame;
          for (let j = 0; j < 3; j++) external.addScaledVector(force.fromArray(m, j * 3), sign * f[j]);
        }
        if (tool >= 0 && this.surfaces.has(other) && c.frame[2] * sign > 0.4) this.supported = true;
        const prop = this.handles.has(geom1) ? geom1 : this.handles.has(geom2) ? geom2 : -1;
        if (prop >= 0) {
          const loads = this.padLoads.get(prop === geom1 ? geom2 : geom1);
          if (loads) {
            const moving = model.geom_bodyid[prop] === this.meta.jaw;
            const inward = force.fromArray(c.frame).dot(handleAxis) * sign * (moving ? 1 : -1);
            if (inward > 0) {
              self.mj.mj_contactForce(model, data, i, this.buffer);
              loads[Number(moving)] += inward * Math.max(0, this.buffer.GetView()[0]);
            }
          }
        }
      }
      c.delete();
    }
    list.delete();
    const decay = Math.exp(-(data.time - this.sampleTime) / 0.02);
    this.sampleTime = data.time;
    for (let side = 0; side < this.contacts.length; side++)
      for (let finger = 0; finger < 2; finger++) {
        const current = this.contacts[side][finger],
          recent = this.recentContacts[side][finger];
        for (let blade = 0; blade < 2; blade++)
          recent[blade] = Math.max(current[blade], recent[blade] * decay);
      }
  }

  opposed(side, recent = false) {
    const [a, b] = (recent ? this.recentContacts : this.contacts)[side];
    return 2 * Math.max(Math.min(a[0], b[1]), Math.min(a[1], b[0]));
  }

  step(pinches) {
    const { data, model, meta, hands } = this.runtime;
    const { scissors: root, hinge: joint, scissorSeats } = this.meta;
    this.sample();
    const hinge = data.qpos[joint];
    const height = data.xpos[root * 3 + 2];
    if (!this.grip)
      for (let side = 0; side < this.contacts.length; side++) {
        const load = this.opposed(side, true);
        if (
          handClosure(hands[side]) < 0.14 ||
          load < 0.25 ||
          Math.abs(pinches[side].axis.dot(handleAxis)) < 0.55
        )
          continue;
        readQuat(bodyQ, data, root).invert();
        station
          .copy(pinches[side].center)
          .sub(rootPosition.fromArray(data.xpos, root * 3))
          .applyQuaternion(bodyQ);
        if (station.y > -0.009 || station.y < -0.057) continue;
        readQuat(wristQ, data, meta.wrists[side]).invert();
        const seat = scissorSeats[side];
        relative
          .copy(wristQ)
          .multiply(bodyQ.invert())
          .multiply(twist.setFromAxisAngle(z, -0.5 * hinge));
        const sign =
          gripAxis
            .copy(x)
            .applyQuaternion(relative)
            .dot(contactAxis.copy(pinches[side].axis).applyQuaternion(wristQ)) >= 0
            ? 1
            : -1;
        const direction = forward.set(0, 1, 0).applyQuaternion(relative).x >= 0 ? 1 : -1;
        this.grip = {
          side,
          seat,
          sign,
          direction,
          station: station.clone().applyAxisAngle(z, 0.5 * hinge),
          rotation: relative.clone(),
          contact: data.time,
          height,
          unsupported: 0,
          openedAt: null,
          load,
          carried: false,
          overload: 0,
          balance: 0,
        };
        this.releaseReason = null;
        break;
      }
    const g = this.grip;
    if (!g) {
      this.relax();
      return;
    }
    const pinch = pinches[g.side];
    const command = handClosure(hands[g.side]);
    g.openedAt = command < 0.14 ? (g.openedAt ?? data.time) : null;
    const load = this.opposed(g.side);
    if ((g.carried ? load : this.opposed(g.side, true)) > 0.1) g.contact = data.time;
    if (!g.carried && command >= 0.14 && pinch.gap < 0.038) {
      station
        .copy(g.station)
        .applyAxisAngle(z, -0.5 * hinge)
        .applyQuaternion(readQuat(bodyQ, data, root))
        .add(rootPosition.fromArray(data.xpos, root * 3));
      if (station.distanceToSquared(pinch.center) < 0.008 ** 2) g.contact = data.time;
    }
    g.load += 0.2 * (load - g.load);
    g.unsupported = this.supported ? Math.max(0, g.unsupported - 2 * meta.dt) : g.unsupported + meta.dt;
    const lost = data.time - g.contact;
    if (!g.carried && lost <= pickupGrace && g.unsupported >= (height > g.height + 0.003 ? 0.012 : 0.032))
      g.carried = true;

    const { seat } = g;
    const [first, second] = this.contacts[g.side];
    const imbalance = first[0] + first[1] - second[0] - second[1];
    g.balance = Math.max(
      -0.004,
      Math.min(0.004, g.balance + meta.dt * 0.01 * Math.max(-4, Math.min(4, imbalance))),
    );
    g.pull = this.externalForce.projectOnPlane(pinch.axis).length();
    const pulling = g.carried && g.pull > 8 + 0.34 * Math.min(60, g.load);
    g.overload = pulling ? g.overload + meta.dt : Math.max(0, g.overload - 2 * meta.dt);
    const openedOnSupport =
      !g.carried && this.supported && g.openedAt !== null && data.time - g.openedAt > pickupGrace;
    if (g.overload > 0.045 || lost > (g.carried ? 0.3 : pickupGrace) || openedOnSupport) {
      this.clearSeat(seat);
      this.releaseReason = g.overload > 0.045 ? 'pull' : 'contact';
      this.grip = null;
      this.relax();
      return;
    }

    const spring = model.qpos_spring;
    const equilibrium = g.carried ? this.open : this.ready;
    spring[joint] += Math.max(-meta.dt * 7, Math.min(meta.dt * 7, equilibrium - spring[joint]));
    const wrist = meta.wrists[g.side],
      eq = model.eq_data,
      i = seat * this.seatStride;
    readQuat(wristQ, data, wrist).invert();
    const trim = 1 - Math.exp(-meta.dt * 22);
    if (g.carried) {
      g.station.x *= 1 - trim;
      g.station.y += (-0.035 - g.station.y) * trim;
      g.station.z += (0.008 - g.station.z) * trim;
      contactAxis.copy(pinch.axis).applyQuaternion(wristQ).multiplyScalar(g.sign);
      forward.copy(x).multiplyScalar(g.direction).projectOnPlane(contactAxis).normalize();
      bladeNormal.crossVectors(contactAxis, forward);
      align.setFromRotationMatrix(basis.makeBasis(contactAxis, forward, bladeNormal));
      g.rotation.slerp(align, trim);
    }
    station
      .copy(g.station)
      .applyAxisAngle(z, -0.5 * hinge)
      .toArray(eq, i);
    twist.setFromAxisAngle(z, 0.5 * hinge);
    anchor
      .copy(pinch.center)
      .addScaledVector(pinch.axis, g.balance)
      .sub(wristPosition.fromArray(data.xpos, wrist * 3))
      .applyQuaternion(wristQ)
      .toArray(eq, i + 3);
    relative.copy(g.rotation).multiply(twist);
    eq[i + 6] = relative.w;
    eq[i + 7] = relative.x;
    eq[i + 8] = relative.y;
    eq[i + 9] = relative.z;
    eq[i + 10] += ((g.carried ? 0.8 : approachRotation) - eq[i + 10]) * trim;
    const time = seat * 2;
    const compliance = g.carried
      ? 0.009 + (approachTime - 0.009) * Math.min(1, command / 0.24)
      : approachTime;
    model.eq_solref[time] += (compliance - model.eq_solref[time]) * trim;
    data.eq_active[seat] = 1;
  }

  dispose() {
    this.buffer.delete();
  }
}
