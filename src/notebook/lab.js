// All indices exposed here are MuJoCo indices in the current compiled model.
const slice = (array, i, n) => Array.from(array.subarray(i * n, (i + 1) * n));
const name = (mj, model, type, id) => mj.mj_id2name(model, type, id);
export function inspect(mj, model, data, full = true) {
  const contacts = [], list = data.contact;
  try {
    for (let i = 0; i < Math.min(data.ncon, 64); i++) {
      const c = list.get(i);
      try {
        contacts.push({ bodies: [c.geom1, c.geom2].map(g => model.geom_bodyid[g]), distance: c.dist, point: Array.from(c.pos) });
      } finally { c.delete(); }
    }
  } finally { list.delete(); }
  return {
    time: data.time, timestep: model.opt.timestep, contacts, count: data.ncon,
    bodies: Array.from({ length: model.nbody }, (_, id) => ({
      id, name: name(mj, model, 1, id), position: slice(data.xpos, id, 3), quaternion: slice(data.xquat, id, 4),
      ...(full && { mass: model.body_mass[id], parent: model.body_parentid[id] }),
    })),
    ...(full && { qpos: Array.from(data.qpos), qvel: Array.from(data.qvel),
      joints: Array.from({ length: model.njnt }, (_, i) => ({
        name: name(mj, model, 3, i), body: model.jnt_bodyid[i], q: model.jnt_qposadr[i], v: model.jnt_dofadr[i],
        type: ['free', 'ball', 'slide', 'hinge'][model.jnt_type[i]], range: slice(model.jnt_range, i, 2),
      })) }),
  };
}

export function cameraPose(mj, model, data, camera) {
  const id = mj.mj_name2id(model, 7, camera);
  if (id < 0) throw Error('Unknown camera: ' + camera);
  mj.mj_camlight(model, data);
  return { name: camera, time: data.time, fov: model.cam_fovy[id], position: slice(data.cam_xpos, id, 3), rotation: slice(data.cam_xmat, id, 9) };
}

export function geometry(model, first) {
  const geoms = [], lights = [];
  for (let i = 0; i < model.ngeom; i++) {
    const body = model.geom_bodyid[i];
    if (body < first) continue;
    const material = model.geom_matid[i];
    const rgba = material < 0 ? slice(model.geom_rgba, i, 4) : slice(model.mat_rgba, material, 4);
    const geom = { body, rgba, type: model.geom_type[i], size: slice(model.geom_size, i, 3),
      pos: slice(model.geom_pos, i, 3), quat: slice(model.geom_quat, i, 4) };
    if (geom.type === 7) {
      const mesh = model.geom_dataid[i], start = model.mesh_vertadr[mesh], face = model.mesh_faceadr[mesh];
      geom.vertices = model.mesh_vert.slice(start * 3, (start + model.mesh_vertnum[mesh]) * 3);
      geom.faces = model.mesh_face.slice(face * 3, (face + model.mesh_facenum[mesh]) * 3);
      const uv = model.mesh_texcoordadr[mesh];
      if (uv >= 0) {
        geom.uv = model.mesh_texcoord.slice(uv * 2, (uv + model.mesh_texcoordnum[mesh]) * 2);
        geom.indices = model.mesh_facetexcoord.slice(face * 3, (face + model.mesh_facenum[mesh]) * 3);
      }
    }
    if (material >= 0) {
      const ids = slice(model.mat_texid, material, model.mat_texid.length / model.nmat);
      const texture = ids.find(t => t >= 0);
      if (texture != null) {
        const width = model.tex_width[texture], height = model.tex_height[texture], channels = model.tex_nchannel[texture];
        const start = model.tex_adr[texture];
        geom.texture = { width, height, channels, bytes: model.tex_data.slice(start, start + width * height * channels) };
      }
    }
    geoms.push(geom);
  }
  for (let i = 0; i < model.nlight; i++) if (model.light_bodyid[i] >= first) {
    lights.push({ body: model.light_bodyid[i], pos: slice(model.light_pos, i, 3), color: slice(model.light_diffuse, i, 3) });
  }
  return { geoms, lights };
}

export function compile(mj, original, { xml, assets }) {
  const vfs = new mj.MjVFS();
  let model, data;
  try {
    for (const [path, bytes] of assets) vfs.addBuffer(path, bytes);
    vfs.addBuffer('project.xml', new TextEncoder().encode(xml));
    model = mj.MjModel.mj_loadXML('project.xml', vfs);
    if (!model) throw Error('MuJoCo rejected the scene');
    if (model.nu !== original.nu || model.nbody < original.nbody || model.nq < original.nq) throw Error('Robot layout changed');
    for (let i = 0; i < original.nbody; i++) {
      if (name(mj, model, 1, i) !== name(mj, original, 1, i)) throw Error('Robot body mapping changed');
    }
    for (const key of ['geom_contype','geom_conaffinity','geom_priority','actuator_gainprm','actuator_biasprm',
      'actuator_forcelimited','actuator_forcerange','body_gravcomp','eq_solimp']) model[key].set(original[key]);
    data = new mj.MjData(model);
    mj.mj_forward(model, data);
    return { model, data, render: geometry(model, original.nbody) };
  } catch (error) {
    data?.delete(); model?.delete();
    throw error;
  } finally { vfs.delete(); }
}

export function saveState(mj, model, data, runtime, lift) {
  const mask = mj.mjtState.mjSTATE_INTEGRATION.value;
  const buffer = new mj.DoubleBuffer(mj.mj_stateSize(model, mask));
  try {
    mj.mj_getState(model, data, buffer, mask);
    return { state: Array.from(buffer.GetView()), lift, eq: model.eq_data.slice(),
      controls: runtime && structuredClone(Object.fromEntries(['position','velocity','target','hands','targets','servo'].map(k => [k, runtime[k]]))) };
  } finally { buffer.delete(); }
}
export function restoreState(mj, model, data, runtime, saved) {
  if (!saved) throw Error('No saved simulation state');
  mj.mj_setState(model, data, saved.state, mj.mjtState.mjSTATE_INTEGRATION.value);
  model.eq_data.set(saved.eq);
  if (runtime) Object.assign(runtime, structuredClone(saved.controls));
  mj.mj_forward(model, data);
  return saved.lift;
}
