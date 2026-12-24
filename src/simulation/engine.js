import { msg } from '../locales/index.js';
import loadMujoco from '@mujoco/mujoco';

export function simulationConfiguration(model, metadata) {
  return {
    timestep: model.opt.timestep,
    solver: ['PGS', 'CG', 'Newton'][model.opt.solver],
    integrator: ['Euler', 'RK4', 'implicit', 'implicitfast', 'discrete'][model.opt.integrator],
    iterations: model.opt.iterations,
    drive: metadata.servo_a?.length
      ? msg.engine.servo
      : metadata.motion_eq?.length
        ? msg.engine.constrained
        : msg.engine.torque,
  };
}

export async function initMujoco(downloads) {
  const [wasmBinary] = await downloads.load(['mujoco']);
  return loadMujoco({ wasmBinary });
}

export function loadModels(mj, bytes, error, count = 1) {
  const vfs = new mj.MjVFS(),
    models = [];
  try {
    if (bytes.xml) {
      for (const [path, data] of bytes.assets) vfs.addBuffer(path, data);
      vfs.addBuffer('model.xml', new TextEncoder().encode(bytes.xml));
    } else vfs.addBuffer('model.mjb', bytes);
    while (models.length < count) {
      const model = bytes.xml
        ? mj.MjModel.mj_loadXML('model.xml', vfs)
        : mj.MjModel.mj_loadModel('model.mjb', vfs);
      if (!model) throw new Error(error);
      models.push(model);
    }
    return models;
  } catch (cause) {
    for (const model of models) model.delete();
    throw cause;
  } finally {
    vfs.delete();
  }
}

export function disableHandContacts(mj, model) {
  const bodies = model.geom_bodyid,
    types = model.geom_contype,
    affinity = model.geom_conaffinity;
  for (let i = 0; i < bodies.length; i++) {
    const name = mj.mj_id2name(model, mj.mjtObj.mjOBJ_BODY.value, bodies[i]);
    if (name?.startsWith('left/') || name?.startsWith('right/')) types[i] = affinity[i] = 0;
  }
}
