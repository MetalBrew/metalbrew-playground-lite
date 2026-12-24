import { motionLinkage } from '../../simulation/robot.js';
import { msg } from '../../locales/index.js';
const clearance = 0.0015;
const nearDistance = 0.006;

export function createCollisionFit(mj, model, data, meta, qp, constraints) {
  const { controlled_q: addresses, driven_v: dofs, robot } = meta;
  const linkage = motionLinkage(mj, model, meta);
  const size = addresses.length,
    bodies = model.geom_bodyid;
  const { subdivisions = 8 } = constraints;
  for (const [key, value] of Object.entries(meta.collision_masks)) model[key].set(value);
  model.geom_margin.fill(nearDistance);
  const flags = model.opt;
  flags.disableflags &= ~mj.mjtDisableBit.mjDSBL_CONTACT.value;
  flags.disableflags |= mj.mjtDisableBit.mjDSBL_MULTICCD.value;
  flags.enableflags &= ~mj.mjtEnableBit.mjENBL_SPECULATIVE.value;
  flags.delete();
  const initial = data.qpos.slice();
  mj.mj_setConst(model, data);
  data.qpos.set(initial);

  const point = new Float64Array(3);
  const firstJac = new mj.DoubleBuffer(3 * model.nv),
    secondJac = new mj.DoubleBuffer(3 * model.nv);
  const linear = new Float64Array(size),
    hessian = new Float64Array(size * size);
  const identity = Array.from({ length: size }, (_, i) =>
    Array.from({ length: size }, (_, j) => Number(i === j)),
  );
  const weights = addresses.map((_, i) => {
    const name = robot.joint_names[i];
    return name.startsWith('waist_') ? 5 : name.includes('/') ? 0.7 : name.includes('_wrist_') ? 1.2 : 2;
  });
  for (let i = 0; i < size; i++) hessian[i * size + i] = weights[i];
  const read = () => addresses.map((address) => data.qpos[address]);
  function set(values) {
    const qpos = data.qpos;
    for (let i = 0; i < size; i++) qpos[addresses[i]] = values[i];
    linkage(qpos);
  }
  const valueAt = (row, values) => row.reduce((sum, value, i) => sum + value * values[i], 0);
  const within = (value, min, max) => value >= min - 1e-6 && value <= max + 1e-6;
  const feasible = (values) =>
    values.every((value, i) => within(value, constraints.lower[i], constraints.upper[i])) &&
    constraints.coupled.every(({ row, lower, upper }) => within(valueAt(row, values), lower, upper));

  function contacts(threshold, visit) {
    mj.mj_kinematics(model, data);
    mj.mj_collision(model, data);
    if (!data.ncon) return true;
    const all = data.contact;
    try {
      for (let i = 0; i < data.ncon; i++) {
        const contact = all.get(i);
        try {
          const { geom1: a, geom2: b } = contact;
          if (
            a < 0 ||
            b < 0 ||
            !(meta.collision_meta.robot[a] && meta.collision_meta.robot[b]) ||
            contact.dist >= threshold
          )
            continue;
          if (visit(contact) === false) return false;
        } finally {
          contact.delete();
        }
      }
    } finally {
      all.delete();
    }
    return true;
  }
  const clear = () => contacts(clearance, () => false);

  function follow(from, to) {
    if (!feasible(to)) return false;
    const steps = from.every((value, i) => Math.abs(value - to[i]) < 1e-6) ? 1 : subdivisions;
    for (let step = 1; step < steps; step++) {
      const qpos = data.qpos,
        ratio = step / steps;
      for (let i = 0; i < size; i++) qpos[addresses[i]] = from[i] + (to[i] - from[i]) * ratio;
      linkage(qpos);
      if (!clear()) return false;
    }
    set(to);
    return clear();
  }

  function project(at, target, previous) {
    set(at);
    const rows = identity.slice();
    const lower = [],
      upper = [];
    for (let i = 0; i < size; i++) {
      const value = at[i];
      linear[i] = weights[i] * (value - target[i]);
      lower.push(Math.max(constraints.lower[i] - value, previous[i] - value - constraints.maxStep[i], -0.18));
      upper.push(Math.min(constraints.upper[i] - value, previous[i] - value + constraints.maxStep[i], 0.18));
      if (lower[i] > upper[i]) return null;
    }
    for (const constraint of constraints.coupled) {
      const value = valueAt(constraint.row, at);
      rows.push(constraint.row);
      lower.push(constraint.lower - value);
      upper.push(constraint.upper - value);
    }
    let hasJacobian = false;
    contacts(nearDistance, (contact) => {
      if (!hasJacobian) {
        mj.mj_comPos(model, data);
        hasJacobian = true;
      }
      const normal = contact.frame;
      point.set(contact.pos);
      mj.mj_jac(model, data, firstJac, null, point, bodies[contact.geom1]);
      mj.mj_jac(model, data, secondJac, null, point, bodies[contact.geom2]);
      const a = firstJac.GetView(),
        b = secondJac.GetView(),
        n = model.nv;
      const row = dofs.map(
        (j) =>
          normal[0] * (b[j] - a[j]) +
          normal[1] * (b[n + j] - a[n + j]) +
          normal[2] * (b[2 * n + j] - a[2 * n + j]),
      );
      const limit = clearance + 0.0003 - contact.dist;
      if (row.reduce((sum, v, i) => sum + v * (v < 0 ? upper[i] : lower[i]), 0) >= limit) return;
      rows.push(row);
      lower.push(limit);
      upper.push(Infinity);
    });
    let update;
    try {
      update = qp.solve(
        hessian,
        linear,
        rows.flat(),
        upper,
        lower,
        new Int32Array(lower.length),
        msg.imitation.collision,
      );
    } catch (error) {
      if (!/DAQP status -[1-6]\b/.test(error.message)) throw error;
      return null;
    }
    return at.map((value, i) => value + update[i]);
  }

  function fit(previous) {
    const target = read().map((value, i) =>
      Math.fround(
        Math.min(
          constraints.upper[i],
          previous[i] + constraints.maxStep[i],
          Math.max(constraints.lower[i], previous[i] - constraints.maxStep[i], value),
        ),
      ),
    );
    if (follow(previous, target)) return target;
    for (let i = 0; i < 4; i++) {
      const trial = project(read(), target, previous)?.map(Math.fround);
      if (!trial) break;
      if (follow(previous, trial)) return trial;
    }
    const tangent = project(previous, target, previous)?.map(Math.fround);
    if (tangent && follow(previous, tangent)) return tangent;
    const goal =
      tangent && tangent.some((value, i) => Math.abs(value - previous[i]) > 0.001) ? tangent : target;
    for (let fraction = 0.5; fraction >= 0.0625; fraction *= 0.5) {
      const step = previous.map((value, i) => Math.fround(value + fraction * (goal[i] - value)));
      if (follow(previous, step)) return step;
    }
    set(previous);
    return previous;
  }
  const home = read();
  const validHome = feasible(home);
  if (!validHome || !clear()) {
    firstJac.delete();
    secondJac.delete();
    throw new Error(validHome ? msg.imitation.initialCollision : msg.imitation.initialLimits);
  }
  function correct(pose) {
    set(pose);
    if (feasible(pose) && clear()) return null;
    return project(pose, pose, pose);
  }
  return {
    home,
    fit,
    clear,
    set,
    correct,
    dispose() {
      firstJac.delete();
      secondJac.delete();
    },
  };
}
