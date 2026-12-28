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
  const fs = mj.FS;
  const directory = '/tmp/lite-model';
  fs.mkdir(directory);
  const paths = [],
    folders = new Set();
  function write(path, value) {
    const parts = path.split('/').filter((part) => part && part !== '.');
    if (parts.includes('..') || !parts.length) throw Error('Invalid model asset path');
    const name = parts.pop();
    let parent = directory;
    for (const part of parts) {
      parent += '/' + part;
      if (!folders.has(parent)) {
        fs.mkdir(parent);
        folders.add(parent);
      }
    }
    const file = parent + '/' + name;
    fs.writeFile(file, value);
    paths.push(file);
    return file;
  }
  try {
    if (bytes.xml) for (const [path, data] of bytes.assets) write(path, data);
    const path = bytes.xml ? write('model.xml', bytes.xml) : write('model.mjb', bytes);
    while (models.length < count) {
      const model = bytes.xml ? mj.MjModel.mj_loadXML(path, vfs) : mj.MjModel.mj_loadModel(path, vfs);
      if (!model) throw new Error(error);
      models.push(model);
    }
    return models;
  } catch (cause) {
    for (const model of models) model.delete();
    throw cause;
  } finally {
    vfs.delete();
    for (const file of paths) fs.unlink(file);
    for (const folder of [...folders].reverse()) fs.rmdir(folder);
    fs.rmdir(directory);
  }
}

export function saveCompiledModel(mj, model, port) {
  const path = '/tmp/lite.mjb';
  try {
    mj.mj_saveModel(model, path, null);
    const bytes = mj.FS.readFile(path);
    port.postMessage(bytes, [bytes.buffer]);
  } finally {
    port.close();
    if (mj.FS.analyzePath(path).exists) mj.FS.unlink(path);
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
