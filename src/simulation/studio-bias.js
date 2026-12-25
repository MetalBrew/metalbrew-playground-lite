import { loadModels } from './engine.js';
import { jawLinkage } from './robot.js';
import { msg } from '../locales/index.js';

export function createStudioBias(mj, names) {
  const previous = new Float64Array(names.length);
  const torque = new Float64Array(names.length);
  let model, data, force, device;
  const axes = [],
    jaws = [];
  function dispose() {
    force?.delete();
    data?.delete();
    model?.delete();
    force = data = model = device = undefined;
    axes.length = jaws.length = 0;
  }
  return {
    configure({ source, grippers, hands }) {
      const { id, tools } = source.spec;
      if (id !== device) {
        dispose();
        torque.fill(0);
        [model] = loadModels(mj, source, msg.robot.mismatch);
        data = new mj.MjData(model);
        force = new mj.DoubleBuffer(model.nv);
        for (let j = 0; j < model.njnt; j++) {
          const name = mj.mj_id2name(model, 3, j)?.slice(id.length + 1);
          if (name?.includes('/') && !hands.includes(name.split('/')[0])) continue;
          const index = names.indexOf(name);
          if (index >= 0) axes.push({ index, q: model.jnt_qposadr[j], v: model.jnt_dofadr[j] });
        }
        for (const [side, tool] of Object.entries(tools)) {
          if (tool !== 'gripper') continue;
          const joint = mj.mj_name2id(model, 3, id + '/' + side + '/dm_' + side + '_gripper_drive_joint');
          jaws.push({ side, update: jawLinkage(mj, model, joint) });
        }
        device = id;
      }
      data.qpos.set(model.qpos0);
      for (const { side, update } of jaws) {
        const drive = grippers?.[side]?.[0];
        if (Number.isFinite(drive)) update(data.qpos, drive);
      }
    },
    compute(positions, stationary) {
      const { qpos, qvel } = data;
      for (const { index, q, v } of axes) {
        qpos[q] = positions[index];
        qvel[v] = stationary ? 0 : (positions[index] - previous[index]) / 0.01;
      }
      previous.set(positions);
      mj.mj_kinematics(model, data);
      mj.mj_comPos(model, data);
      mj.mj_comVel(model, data);
      mj.mj_rne(model, data, 0, force);
      const bias = force.GetView();
      for (const { index, v } of axes) torque[index] = bias[v];
      return torque;
    },
    dispose,
  };
}
