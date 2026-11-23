import { Matrix4, Quaternion, Vector3 } from 'three';

const rootPosition = new Vector3(), wristPosition = new Vector3(), anchor = new Vector3(), station = new Vector3();
const bodyQ = new Quaternion(), wristQ = new Quaternion(), twist = new Quaternion(), relative = new Quaternion(), align = new Quaternion();
const force = new Vector3(), contactAxis = new Vector3(), gripAxis = new Vector3(), handleAxis = new Vector3();
const forward = new Vector3(), bladeNormal = new Vector3(), basis = new Matrix4();
const x = new Vector3(1, 0, 0), z = new Vector3(0, 0, 1);
const toRadians = Math.PI / 180;
const approachTime = .016, approachRotation = .035;

function readQuat(out, data, body) {
  const q = data.xquat, o = body * 4;
  return out.set(q[o + 1], q[o + 2], q[o + 3], q[o]);
}

export class ScissorGrip {
  constructor(runtime) {
    this.runtime = runtime;
    this.meta = runtime.meta.shipping;
    this.contacts = this.meta.scissorPads.map(pair => pair.map(() => new Float64Array(2)));
    this.padLoads = new Map(this.meta.scissorPads.flatMap((pair, side) => pair.map((id, finger) => [id, this.contacts[side][finger]])));
    this.grippers = this.meta.fingers.map((pair, side) => new Set([...pair.flat(), ...this.meta.scissorPads[side]]));
    this.handles = new Set(this.meta.scissorHandles);
    this.surfaces = new Set(this.meta.paperSupport);
    this.tools = new Set(this.meta.paperTools);
    this.externalForce = new Vector3();
    this.releaseReason = null;
    [this.ready, this.open] = this.meta.scissorAngles.map(degrees => degrees * toRadians);
    this.buffer = new self.mj.DoubleBuffer(6);
    this.seatStride = runtime.model.eq_data.length / runtime.model.neq;
  }

  reset() {
    this.grip = null;
    this.releaseReason = null;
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
    const { model, meta } = this.runtime, { hinge } = this.meta;
    model.qpos_spring[hinge] = Math.max(this.ready, model.qpos_spring[hinge] - meta.dt * 7);
  }

  sample() {
    const { data, model } = this.runtime;
    handleAxis.copy(x).applyAxisAngle(z, -.5 * data.qpos[this.meta.hinge])
      .applyQuaternion(readQuat(bodyQ, data, this.meta.scissors));
    for (const pair of this.contacts) for (const loads of pair) loads.fill(0);
    this.supported = false;
    const external = this.externalForce.set(0, 0, 0), grip = this.grip;
    if (grip?.carried) {
      const applied = data.xfrc_applied;
      external.fromArray(applied, this.meta.scissors * 6).add(force.fromArray(applied, this.meta.jaw * 6));
    }
    const list = data.contact;
    for (let i = 0; i < data.ncon; i++) {
      const c = list.get(i), { geom1, geom2 } = c;
      if (c.dist < .00025) {
        const tool = this.tools.has(geom1) ? geom1 : this.tools.has(geom2) ? geom2 : -1;
        const other = tool === geom1 ? geom2 : geom1;
        if (grip?.carried && tool >= 0 && !this.grippers[grip.side].has(other) && !this.tools.has(other)) {
          self.mj.mj_contactForce(model, data, i, this.buffer);
          const f = this.buffer.GetView(), m = c.frame, sign = tool === geom2 ? 1 : -1;
          for (let j = 0; j < 3; j++) external.addScaledVector(force.fromArray(m, j * 3), sign * f[j]);
        }
        if (this.surfaces.has(geom1) && this.tools.has(geom2) || this.surfaces.has(geom2) && this.tools.has(geom1)) this.supported = true;
        const prop = this.handles.has(geom1) ? geom1 : this.handles.has(geom2) ? geom2 : -1;
        if (prop >= 0) {
          const loads = this.padLoads.get(prop === geom1 ? geom2 : geom1);
          if (loads) {
            const moving = model.geom_bodyid[prop] === this.meta.jaw;
            const inward = force.fromArray(c.frame).dot(handleAxis) * (prop === geom2 ? 1 : -1) * (moving ? 1 : -1);
            if (inward > .15) {
              self.mj.mj_contactForce(model, data, i, this.buffer);
              loads[Number(moving)] += inward * Math.max(0, this.buffer.GetView()[0]);
            }
          }
        }
      }
      c.delete();
    }
    list.delete();
  }

  opposed(side) {
    const [a, b] = this.contacts[side];
    return 2 * Math.max(Math.min(a[0], b[1]), Math.min(a[1], b[0]));
  }

  step(pinches) {
    const { data, model, meta, hands } = this.runtime;
    const { scissors: root, hinge: joint, scissorSeats } = this.meta;
    this.sample();
    const hinge = data.qpos[joint];
    if (!this.grip) for (let side = 0; side < 2; side++) {
      const load = this.opposed(side);
      if (hands[side][0] < .14 || load < .45) continue;
      readQuat(bodyQ, data, root).invert();
      station.copy(pinches[side].center).sub(rootPosition.fromArray(data.xpos, root * 3)).applyQuaternion(bodyQ);
      if (station.y > -.013 || station.y < -.054) continue;
      readQuat(wristQ, data, meta.wrists[side]).invert();
      const seat = scissorSeats[side];
      relative.copy(wristQ).multiply(bodyQ.invert()).multiply(twist.setFromAxisAngle(z, -.5 * hinge));
      const sign = gripAxis.copy(x).applyQuaternion(relative).dot(contactAxis.copy(pinches[side].axis).applyQuaternion(wristQ)) >= 0 ? 1 : -1;
      const direction = forward.set(0, 1, 0).applyQuaternion(relative).x >= 0 ? 1 : -1;
      this.grip = { side, seat, sign, direction, station: station.clone().applyAxisAngle(z, .5 * hinge), rotation: relative.clone(),
        contact: data.time, unsupported: 0, load, carried: false, overload: 0, balance: 0 };
      this.releaseReason = null;
      break;
    }
    const g = this.grip;
    if (!g) { this.relax(); return; }
    const load = this.opposed(g.side);
    if (load > .1) g.contact = data.time;
    g.load += .20 * (load - g.load);
    g.unsupported = this.supported ? 0 : g.unsupported + meta.dt;
    if (g.unsupported >= .048) g.carried = true;

    const { seat } = g;
    const pinch = pinches[g.side];
    const [first, second] = this.contacts[g.side];
    const imbalance = first[0] + first[1] - second[0] - second[1];
    g.balance = Math.max(-.004, Math.min(.004, g.balance + meta.dt * .010 * Math.max(-4, Math.min(4, imbalance))));
    g.pull = this.externalForce.projectOnPlane(pinch.axis).length();
    const pulling = g.carried && g.pull > 8 + .34 * Math.min(60, g.load);
    g.overload = pulling ? g.overload + meta.dt : Math.max(0, g.overload - 2 * meta.dt);
    const lost = data.time - g.contact;
    if (g.overload > .045 || lost > (g.carried ? .30 : .060) || !g.carried && hands[g.side][0] < .14) {
      this.clearSeat(seat);
      this.releaseReason = g.overload > .045 ? 'pull' : 'contact';
      this.grip = null;
      this.relax();
      return;
    }

    const spring = model.qpos_spring;
    const equilibrium = g.carried ? this.open : this.ready;
    spring[joint] += Math.max(-meta.dt * 7, Math.min(meta.dt * 7, equilibrium - spring[joint]));
    const wrist = meta.wrists[g.side], eq = model.eq_data, i = seat * this.seatStride;
    readQuat(wristQ, data, wrist).invert();
    const trim = 1 - Math.exp(-meta.dt * 22);
    g.station.x *= 1 - trim;
    if (g.carried) {
      g.station.y += (-.035 - g.station.y) * trim;
      g.station.z += (.008 - g.station.z) * trim;
      contactAxis.copy(pinch.axis).applyQuaternion(wristQ).multiplyScalar(g.sign);
      forward.copy(x).multiplyScalar(g.direction).projectOnPlane(contactAxis).normalize();
      bladeNormal.crossVectors(contactAxis, forward);
      align.setFromRotationMatrix(basis.makeBasis(contactAxis, forward, bladeNormal));
      g.rotation.slerp(align, trim);
    }
    station.copy(g.station).applyAxisAngle(z, -.5 * hinge).toArray(eq, i);
    twist.setFromAxisAngle(z, .5 * hinge);
    anchor.copy(pinch.center).addScaledVector(pinch.axis, g.balance)
      .sub(wristPosition.fromArray(data.xpos, wrist * 3)).applyQuaternion(wristQ).toArray(eq, i + 3);
    relative.copy(g.rotation).multiply(twist);
    eq[i + 6] = relative.w; eq[i + 7] = relative.x; eq[i + 8] = relative.y; eq[i + 9] = relative.z;
    eq[i + 10] += ((g.carried ? .8 : approachRotation) - eq[i + 10]) * trim;
    const time = seat * 2;
    const compliance = g.carried ? .009 + (approachTime - .009) * Math.min(1, hands[g.side][0] / .24) : approachTime;
    model.eq_solref[time] += (compliance - model.eq_solref[time]) * trim;
    data.eq_active[seat] = 1;
  }

  dispose() { this.buffer.delete(); }
}
