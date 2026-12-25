export function createStudioBias(mj, { model, data, meta }) {
  const dofs = meta.driven_v;
  const previous = new Float64Array(dofs.length);
  const torque = new Float64Array(dofs.length);
  const force = new mj.DoubleBuffer(model.nv);
  return {
    compute(positions, stationary) {
      const velocity = data.qvel;
      velocity.fill(0);
      if (!stationary) {
        for (let i = 0; i < dofs.length; i++) velocity[dofs[i]] = (positions[i] - previous[i]) / 0.01;
      }
      previous.set(positions);
      mj.mj_kinematics(model, data);
      mj.mj_comPos(model, data);
      mj.mj_comVel(model, data);
      mj.mj_rne(model, data, 0, force);
      velocity.fill(0);
      const bias = force.GetView();
      for (let i = 0; i < dofs.length; i++) torque[i] = bias[dofs[i]];
      return torque;
    },
    dispose() {
      force.delete();
    },
  };
}
