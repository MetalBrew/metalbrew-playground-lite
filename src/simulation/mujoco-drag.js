export function createMuJoCoDrag(mj, model, data, { planar = false, props = null } = {}) {
  const jp = new mj.DoubleBuffer(3 * model.nv),
    jr = new mj.DoubleBuffer(3 * model.nv);
  const point = [0, 0, 0],
    delta = [0, 0, 0],
    force = [0, 0, 0],
    torque = [0, 0, 0];
  let drag;
  function set(value) {
    if (!value) {
      drag = null;
      return;
    }
    if (!drag || drag.body !== value.body) {
      const rotation = data.xmat.subarray(value.body * 9, value.body * 9 + 9);
      const delta = value.point.map((v, i) => v - data.xpos[value.body * 3 + i]);
      const local = [0, 1, 2].map(
        (i) => rotation[i] * delta[0] + rotation[i + 3] * delta[1] + rotation[i + 6] * delta[2],
      );
      const root = model.body_rootid[value.body];
      const free = model.jnt_type[model.body_jntadr[root]] === mj.mjtJoint.mjJNT_FREE.value;
      drag = { body: value.body, local, free, root };
    }
    drag.target = value.target;
    drag.stiffness = value.stiffness;
    drag.limit = value.limit;
  }
  function apply(output) {
    if (!drag) return;
    const { body, local, target, limit, root, free } = drag,
      bodyOffset = body * 3;
    const centered = free || planar || props?.includes(body);
    const mass = free ? model.body_subtreemass[root] : centered ? model.body_mass[body] : 1;
    const stiffness = free ? Math.min(drag.stiffness, 3600 * mass) : drag.stiffness;
    const position = data.xpos,
      rotation = data.xmat,
      com = data.xipos;
    for (let axis = 0; axis < 3; axis++) {
      const i = body * 9 + axis * 3;
      const anchor =
        position[bodyOffset + axis] +
        rotation[i] * local[0] +
        rotation[i + 1] * local[1] +
        rotation[i + 2] * local[2];
      delta[axis] = target[axis] - anchor;
      point[axis] = free ? data.subtree_com[root * 3 + axis] : centered ? com[bodyOffset + axis] : anchor;
    }
    mj.mj_jac(model, data, jp, jr, point, free ? root : body);
    const jacobian = jp.GetView(),
      velocity = data.qvel;
    const damping = 2 * Math.sqrt(stiffness * mass);
    const pull = free ? Math.min(stiffness, (1.5 * damping) / (Math.hypot(...delta) || 1)) : stiffness;
    for (let axis = 0; axis < 3; axis++) {
      let speed = 0;
      for (let joint = 0; joint < model.nv; joint++)
        speed += jacobian[axis * model.nv + joint] * velocity[joint];
      force[axis] = planar && axis === 2 ? 0 : pull * delta[axis] - damping * speed;
    }
    const scale = Math.min(1, limit / (Math.hypot(...force) || 1));
    for (let axis = 0; axis < 3; axis++) force[axis] *= scale;
    mj.mj_applyFT(model, data, force, torque, point, free ? root : body, output);
  }
  return {
    set,
    apply,
    get active() {
      return !!drag;
    },
    dispose() {
      jp.delete();
      jr.delete();
    },
  };
}
