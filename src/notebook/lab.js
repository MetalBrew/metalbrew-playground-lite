import { cameraOptics } from '../simulation/wrist-camera-mounts.js';

const slice = (array, i, n) => Array.from(array.subarray(i * n, (i + 1) * n));
const name = (mj, model, type, id) => mj.mj_id2name(model, type, id);
export function sceneObjects(mj, model, robots) {
  const robot = new Set(robots.flatMap(({ bodies }) => Object.values(bodies)));
  const objects = [];
  for (let id = 1; id < model.nbody; id++) {
    if (robot.has(id) || model.body_mocapid[id] >= 0) continue;
    const parent = model.body_parentid[id];
    const root = objects[parent];
    if (root?.free) {
      objects[id] = root;
      continue;
    }
    const joint = model.body_jntadr[id];
    objects[id] = {
      body: id,
      name: name(mj, model, 1, id),
      mass: model.body_mass[id],
      gravcomp: model.body_gravcomp[id],
      free: joint >= 0 && model.jnt_type[joint] === 0,
      fixed: !parent && model.body_jntnum[id] === 0,
    };
  }
  return objects;
}

export function moveObject(model, data, body, pose) {
  const joint = model.body_jntadr[body];
  if (!(body > 0 && joint >= 0 && model.jnt_type[joint] === 0))
    throw Error('Expected a free body');
  if (pose.length !== 7 || !pose.every(Number.isFinite) || Math.abs(Math.hypot(...pose.slice(3)) - 1) > 1e-5)
    throw Error('Invalid pose');
  const dof = model.jnt_dofadr[joint];
  data.qpos.set(pose, model.jnt_qposadr[joint]);
  data.qvel.fill(0, dof, dof + 6);
}

export function inspect(mj, model, data, full = true) {
  const contacts = [],
    list = data.contact;
  try {
    for (let i = 0; i < Math.min(data.ncon, 64); i++) {
      const c = list.get(i);
      try {
        contacts.push({
          bodies: [c.geom1, c.geom2].map((g) => model.geom_bodyid[g]),
          distance: c.dist,
          point: Array.from(c.pos),
        });
      } finally {
        c.delete();
      }
    }
  } finally {
    list.delete();
  }
  return {
    time: data.time,
    timestep: model.opt.timestep,
    contacts,
    count: data.ncon,
    bodies: Array.from({ length: model.nbody }, (_, id) => ({
      id,
      name: name(mj, model, 1, id),
      position: slice(data.xpos, id, 3),
      quaternion: slice(data.xquat, id, 4),
      ...(full && { mass: model.body_mass[id], parent: model.body_parentid[id] }),
    })),
    ...(full && {
      qpos: Array.from(data.qpos),
      qvel: Array.from(data.qvel),
      joints: Array.from({ length: model.njnt }, (_, i) => ({
        name: name(mj, model, 3, i),
        body: model.jnt_bodyid[i],
        q: model.jnt_qposadr[i],
        v: model.jnt_dofadr[i],
        type: ['free', 'ball', 'slide', 'hinge'][model.jnt_type[i]],
        range: slice(model.jnt_range, i, 2),
      })),
    }),
  };
}

export function cameraPose(mj, model, data, camera, selected) {
  let id = mj.mj_name2id(model, 7, camera);
  if (id < 0 && selected) id = mj.mj_name2id(model, 7, selected + '/' + camera);
  if (id < 0) throw Error('Unknown camera: ' + camera);
  mj.mj_camlight(model, data);
  return {
    name: camera,
    time: data.time,
    ...cameraOptics(model, id),
    position: slice(data.cam_xpos, id, 3),
    rotation: slice(data.cam_xmat, id, 9),
  };
}

export function geometry(mj, model, specs, visualBodies, sharedGeoms) {
  const geoms = [],
    lights = [],
    shared = new Set(visualBodies);
  const robots = specs.map((spec) => {
    const prefix = spec.id + '/';
    const bodies = {};
    for (let i = 1; i < model.nbody; i++) {
      const key = name(mj, model, 1, i);
      if (!key?.startsWith(prefix)) continue;
      bodies[key.slice(prefix.length)] = i;
      shared.add(i);
    }
    return { spec, bodies };
  });
  for (let i = 0; i < model.ngeom; i++) {
    const body = model.geom_bodyid[i];
    if (
      (body === 0 ? sharedGeoms?.has(i) || model.geom_type[i] === 0 : shared.has(body)) ||
      model.body_mocapid[body] >= 0
    )
      continue;
    const material = model.geom_matid[i];
    const rgba = material < 0 ? slice(model.geom_rgba, i, 4) : slice(model.mat_rgba, material, 4);
    const geom = {
      body,
      name: name(mj, model, 1, body),
      rgba,
      type: model.geom_type[i],
      size: slice(model.geom_size, i, 3),
      pos: slice(model.geom_pos, i, 3),
      quat: slice(model.geom_quat, i, 4),
    };
    if (geom.type === 7) {
      const mesh = model.geom_dataid[i],
        start = model.mesh_vertadr[mesh],
        face = model.mesh_faceadr[mesh];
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
      const texture = ids.find((t) => t >= 0);
      if (texture != null) {
        const width = model.tex_width[texture],
          height = model.tex_height[texture],
          channels = model.tex_nchannel[texture];
        const start = model.tex_adr[texture];
        geom.texture = {
          width,
          height,
          channels,
          bytes: model.tex_data.slice(start, start + width * height * channels),
        };
      }
    }
    geoms.push(geom);
  }
  for (let i = 0; i < model.nlight; i++)
    if (!shared.has(model.light_bodyid[i]) || !model.light_bodyid[i]) {
      lights.push({
        body: model.light_bodyid[i],
        pos: slice(model.light_pos, i, 3),
        color: slice(model.light_diffuse, i, 3),
      });
    }
  return { geoms, lights, robots };
}

export function saveState(mj, model, data, runtime, simulations, selected, teleop) {
  const mask = mj.mjtState.mjSTATE_INTEGRATION.value;
  const buffer = new mj.DoubleBuffer(mj.mj_stateSize(model, mask));
  try {
    mj.mj_getState(model, data, buffer, mask);
    return {
      state: buffer.GetView().slice(),
      selected,
      teleop,
      eq: model.eq_data.slice(),
      solref: model.eq_solref.slice(),
      bias: model.actuator_biasprm.slice(),
      extension: runtime?.extension.checkpoint?.(runtime),
      controls: new Map([...simulations].map(([id, slot]) => [id, saveController(slot)])),
    };
  } finally {
    buffer.delete();
  }
}
export function saveController(slot) {
  return structuredClone({
    robot: slot.robot.checkpoint(),
    targets: slot.targets,
    openHands: slot.openHands,
    period: slot.period,
    liftTarget: slot.liftTarget,
    command: slot.command,
    position: slot.position,
    positionMode: slot.positionMode,
  });
}

export function restoreController(slot, state) {
  const { robot, command, ...values } = structuredClone(state);
  // The actuator rows in slot.commands must stay views of the SDK write buffer.
  slot.command.set(command);
  Object.assign(slot, values);
  slot.robot.restore(robot);
}

export function restoreState(mj, model, data, runtime, simulations, saved) {
  if (!saved) throw Error('No saved simulation state');
  mj.mj_setState(model, data, saved.state, mj.mjtState.mjSTATE_INTEGRATION.value);
  model.eq_data.set(saved.eq);
  model.eq_solref.set(saved.solref);
  model.actuator_biasprm.set(saved.bias);
  for (const [id, state] of saved.controls) restoreController(simulations.get(id), state);
  if (saved.extension != null) runtime.extension.restore?.(runtime, structuredClone(saved.extension));
  mj.mj_forward(model, data);
}
