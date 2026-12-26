import loadMujoco from '@mujoco/mujoco';

export function simulationConfiguration(mj, model) {
  const opt = model.opt;
  const config = {
    timestep: opt.timestep,
    gravity: Array.from(opt.gravity),
    solver: ['PGS', 'CG', 'Newton'][opt.solver],
    integrator: ['Euler', 'RK4', 'implicit', 'implicitfast', 'discrete'][opt.integrator],
    iterations: opt.iterations,
    tolerance: opt.tolerance,
    warmstart: !(opt.disableflags & mj.mjtDisableBit.mjDSBL_WARMSTART.value),
    dof: model.nv,
    bodies: model.nbody - 1,
  };
  opt.delete();
  return config;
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
