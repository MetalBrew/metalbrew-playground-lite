import { Quaternion, Vector3 } from 'three';
import { Liquid } from '@lite/shared/liquid/physics.js';

class ThreadedLid {
  constructor(thread, flask, model, data) {
    this.thread = thread;
    this.flask = flask;
    this.model = model;
    this.data = data;
    this.relpose = (model.eq_data.length / model.neq) * thread.weld + 6;
    this.relative = new Quaternion();
    this.flaskRotation = new Quaternion();
    this.offset = new Vector3();
  }

  reset() {
    this.data.eq_active[this.thread.weld] = 1;
    this.model.eq_data.set([1, 0, 0, 0], this.relpose);
    this.releaseTime = -Infinity;
    this.raised = false;
  }

  engaged() {
    return Boolean(this.data.eq_active[this.thread.weld]);
  }

  preload() {
    const [[angle, dof]] = this.thread.joints;
    this.data.qfrc_applied[dof] = this.engaged()
      ? -this.thread.preload * Math.max(0, 1 - Math.max(0, this.data.qpos[angle]) / 0.16)
      : 0;
  }

  update() {
    const data = this.data;
    const { qpos, qvel, xquat, xpos } = data;
    const { thread } = this;
    const [[angle, speed], [rise, liftSpeed]] = thread.joints;
    if (this.engaged()) {
      if (qpos[angle] >= thread.turn - 0.055) {
        data.eq_active[thread.weld] = 0;
        this.raised = false;
        this.releaseTime = data.time;
      }
      return;
    }
    const flask = this.flask * 4;
    const lid = thread.body * 4;
    const flaskPosition = this.flask * 3;
    const lidPosition = thread.body * 3;
    this.flaskRotation.set(xquat[flask + 1], xquat[flask + 2], xquat[flask + 3], xquat[flask]).conjugate();
    this.offset
      .set(
        xpos[lidPosition] - xpos[flaskPosition],
        xpos[lidPosition + 1] - xpos[flaskPosition + 1],
        xpos[lidPosition + 2] - xpos[flaskPosition + 2],
      )
      .applyQuaternion(this.flaskRotation);
    const target = thread.seat + thread.turn * thread.pitch;
    const sideways = this.offset.x ** 2 + this.offset.y ** 2;
    if (this.offset.z > target + 0.009 || sideways > 0.015 ** 2) this.raised = true;
    if (
      !this.raised ||
      data.time - this.releaseTime < 0.12 ||
      Math.abs(this.offset.z - target) > 0.0055 ||
      sideways > 0.0065 ** 2
    )
      return;
    this.relative
      .set(xquat[lid + 1], xquat[lid + 2], xquat[lid + 3], xquat[lid])
      .premultiply(this.flaskRotation);
    if (1 - 2 * (this.relative.x ** 2 + this.relative.y ** 2) < 0.975) return;
    qpos[angle] = thread.turn - 0.27;
    const phase = Math.atan2(this.relative.z, this.relative.w) - qpos[angle] / 2;
    this.model.eq_data.set([Math.cos(phase), 0, 0, Math.sin(phase)], this.relpose);
    qpos[rise] = qpos[angle] * thread.pitch;
    qvel[speed] = 0;
    qvel[liftSpeed] = 0;
    data.eq_active[thread.weld] = 1;
  }
}

class Thermos {
  constructor({ meta, model, data }) {
    this.config = meta.thermos;
    this.data = data;
    this.liquid = new Liquid(this.config);
    this.inner = new ThreadedLid(this.config.thread, this.config.bodies.flask, model, data);
    this.outer = new ThreadedLid(this.config.outerThread, this.config.bodies.flask, model, data);
    this.reset();
  }

  reset() {
    this.liquid.reset();
    this.inner.reset();
    this.outer.reset();
    this.openness = 0;
    this.power = false;
  }

  detents() {
    this.inner.preload();
    this.outer.preload();
    const [angle, dof] = this.config.joints.valve;
    const travel = this.config.valveTravel;
    const q = this.data.qpos[angle];
    const distance = Math.min(q, travel - q);
    this.data.qfrc_applied[dof] =
      (q > travel / 2 ? 1 : -1) * 0.14 * Math.max(0, 1 - Math.max(0, distance) / 0.29);
  }

  step() {
    this.inner.update();
    this.outer.update();
    const { joints, valveTravel } = this.config;
    const angle = this.data.qpos[joints.valve[0]];
    this.openness = Math.min(1, Math.max(0, (angle / valveTravel - 0.04) / 0.96));
    this.power = this.data.qpos[joints.switch[0]] > 0;
    this.liquid.update(this.data, this.openness, this.power, this.inner.engaged() || this.outer.engaged());
  }
}

export function initialize(runtime) {
  const impedance = runtime.model.geom_solimp;
  for (const [geom, values] of runtime.meta.thermos.cableContactImpedance ?? []) {
    impedance.set(values, 5 * geom);
  }
  runtime.thermos = new Thermos(runtime);
}
export function reset(runtime) {
  runtime.thermos.reset();
}
export function beforeStep(runtime) {
  runtime.thermos.detents();
}
export function step(runtime) {
  runtime.thermos.step();
}

export function status({ thermos }, result) {
  const { liquid, config, openness, power } = thermos;
  const surface = liquid.stored > 0 ? liquid.level() : 0;
  result.thermos = {
    ...liquid.snapshot(),
    flow: openness,
    power,
    wet: liquid.wet,
    boiling: liquid.boiling,
    volume: liquid.stored,
    temperature: liquid.temperature,
    capacity: config.flask.capacity,
    spilled: liquid.spilled,
    sealed: thermos.inner.engaged(),
    covered: thermos.outer.engaged(),
    lamps: config.lamps,
    flask: config.bodies.flask,
    surface,
    surfaceRadius: liquid.radius(surface),
    mouth: config.flask.mouth,
    desk: config.desk,
  };
}

export function transfer({ thermos: before }, { thermos: after }) {
  before.liquid.transferTo(after.liquid);
  for (const key of ['inner', 'outer']) {
    const from = before[key],
      to = after[key];
    to.raised = from.raised;
    to.releaseTime = from.releaseTime;
    to.data.eq_active[to.thread.weld] = Number(from.engaged());
    to.model.eq_data.set(from.model.eq_data.slice(from.relpose, from.relpose + 4), to.relpose);
  }
}
