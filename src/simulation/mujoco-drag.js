export function createMuJoCoDrag(mj, model, data, { planar = false, props = null } = {}) {
  const jp = new mj.DoubleBuffer(3 * model.nv), jr = new mj.DoubleBuffer(3 * model.nv);
  const point = [0, 0, 0], force = [0, 0, 0], torque = [0, 0, 0];
  let drag;
  function set(value) {
    if (!value) { drag = null; return; }
    if (!drag || drag.body !== value.body) {
      const rotation = data.xmat.subarray(value.body * 9, value.body * 9 + 9);
      const delta = value.point.map((v, i) => v - data.xpos[value.body * 3 + i]);
      const local = [0, 1, 2].map((i) => rotation[i] * delta[0] + rotation[i + 3] * delta[1] + rotation[i + 6] * delta[2]);
      drag = { body: value.body, local };
    }
    drag.target = value.target;
    drag.stiffness = value.stiffness;
    drag.limit = value.limit;
  }
  function apply(output) {
    if (!drag) return;
    const { body, local, target, stiffness, limit } = drag, bodyOffset = body * 3;
    const prop = props?.includes(body);
    const position = data.xpos, rotation = data.xmat, com = data.xipos;
    for (let axis = 0; axis < 3; axis++) {
      const i = body * 9 + axis * 3;
      point[axis] = planar || prop ? com[bodyOffset + axis] : position[bodyOffset + axis] + rotation[i] * local[0] + rotation[i + 1] * local[1] + rotation[i + 2] * local[2];
    }
    mj.mj_jac(model, data, jp, jr, point, body);
    const jacobian = jp.GetView(), velocity = data.qvel;
    const damping = 2 * Math.sqrt(stiffness * (planar || prop ? model.body_mass[body] : 1));
    for (let axis = 0; axis < 3; axis++) {
      const i = body * 9 + axis * 3;
      let speed = 0;
      for (let joint = 0; joint < model.nv; joint++) speed += jacobian[axis * model.nv + joint] * velocity[joint];
      const anchor = planar || prop ? position[bodyOffset + axis] + rotation[i] * local[0] + rotation[i + 1] * local[1] + rotation[i + 2] * local[2] : point[axis];
      force[axis] = planar && axis === 2 ? 0 : stiffness * (target[axis] - anchor) - damping * speed;
    }
    const scale = Math.min(1, limit / (Math.hypot(...force) || 1));
    for (let axis = 0; axis < 3; axis++) force[axis] *= scale;
    mj.mj_applyFT(model, data, force, torque, point, body, output);
  }
  return { set, apply, get active() { return !!drag; }, dispose() { jp.delete(); jr.delete(); } };
}
