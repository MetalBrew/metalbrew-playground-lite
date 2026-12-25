export function resolveReferences(mj, model, value) {
  const types = { body: 1, joint: 3, geom: 5, site: 6, pair: 15, equality: 17, actuator: 19 };
  function resolve(ref) {
    if (!ref || typeof ref !== 'object') return ref;
    if (Array.isArray(ref)) return ref.map(resolve);
    if (!Object.hasOwn(ref, '$mj'))
      return Object.fromEntries(Object.entries(ref).map(([k, v]) => [k, resolve(v)]));
    const { $mj: kind, name } = ref;
    const type = kind === 'contact' ? 'body' : kind === 'qpos' || kind === 'dof' ? 'joint' : kind;
    if (!Object.hasOwn(types, type) || typeof name !== 'string' || !name)
      throw Error('Invalid MuJoCo reference ' + kind);
    const id = mj.mj_name2id(model, types[type], name);
    if (id < 0) throw Error('Missing MuJoCo ' + type + ' ' + name);
    if (kind === 'qpos') return model.jnt_qposadr[id];
    if (kind === 'dof') return model.jnt_dofadr[id];
    if (kind !== 'contact') return id;
    const start = model.body_geomadr[id],
      end = start + model.body_geomnum[id];
    let match = -1;
    for (let i = start; i < end; i++) {
      if (model.geom_contype[i] !== ref.contype) continue;
      if (match >= 0) throw Error('Ambiguous contact on ' + name);
      match = i;
    }
    if (match < 0) throw Error('Missing contact on ' + name);
    return match;
  }
  return resolve(value);
}

function remapLayout(mj, model, meta, workspace = false) {
  const { bodies, joints, actuators, equalities, pairs, geoms } = meta.layout;
  const lookup = (type, name) => {
    const id = mj.mj_name2id(model, type, name);
    if (id < 0 && !workspace) throw Error('Missing MuJoCo object ' + name);
    return id;
  };
  const body = bodies.map((name) => mj.mj_name2id(model, 1, name));
  meta.removedBodies = bodies.filter((_, i) => body[i] < 0);
  const actuator = actuators.map((name) => lookup(19, name));
  const eq = equalities.map((name) => lookup(17, name));
  const pair = pairs.map((name) => lookup(15, name));
  const map = (items, indices) => items.map((i) => indices[i]);
  const collision = meta.collision_meta;
  meta.objects = map(meta.objects, body).filter((id) => id >= 0);
  meta.wrists = meta.wrists.map((i) => lookup(1, bodies[i]));
  meta.motion_eq = map(meta.motion_eq, eq);
  const render = new Array(model.nbody);
  body.forEach((id, i) => {
    if (id >= 0) render[id] = i;
  });
  let next = bodies.length;
  for (let i = 0; i < render.length; i++) render[i] ??= next++;
  meta.render_bodies = render;
  meta.renderCount = next;

  const q = [],
    v = [];
  for (const [index, [name, type]] of joints.entries()) {
    const owner = Array.isArray(name) ? body[name[0]] : null;
    const id =
      owner === null
        ? mj.mj_name2id(model, 3, name)
        : owner >= 0 && name[1] < model.body_jntnum[owner]
          ? model.body_jntadr[owner] + name[1]
          : -1;
    if (id < 0 && (workspace || meta.object_q.includes(q.length))) {
      const width = type === 0 ? 6 : type === 1 ? 3 : 1;
      v.push(...Array(width).fill(-1));
      q.push(...Array(width + (type <= 1 ? 1 : 0)).fill(-1));
      continue;
    }
    if (id < 0) throw Error('Missing MuJoCo joint ' + name);
    const start = model.jnt_qposadr[id];
    const source = meta.layout.free?.[index];
    if (source && source.some((value, i) => Math.abs(value - model.qpos0[start + i]) > 1e-7)) {
      for (let i = 0; i < 7; i++) meta.initial.qpos[q.length + i] = model.qpos0[start + i];
    }
    if (type !== model.jnt_type[id]) throw Error('Changed joint type ' + name);
    const width = type === 0 ? 6 : type === 1 ? 3 : 1;
    for (let i = 0; i < width; i++) v.push(model.jnt_dofadr[id] + i);
    for (let i = 0; i < width + (type <= 1 ? 1 : 0); i++) q.push(model.jnt_qposadr[id] + i);
  }
  const scatter = (target, indices, values) => {
    indices.forEach((j, i) => {
      if (j >= 0 && j < target.length) target[j] = values[i];
    });
    return target;
  };
  meta.initial.qpos = scatter(Array.from(model.qpos0), q, meta.initial.qpos);
  meta.initial.qvel = scatter(Array(model.nv).fill(0), v, meta.initial.qvel);
  for (const key of ['controlled_q', 'driven_q', 'object_q'])
    meta[key] = map(meta[key], q).filter((i) => i >= 0);
  for (const key of ['driven_v', 'object_v']) meta[key] = map(meta[key], v).filter((i) => i >= 0);
  meta.servo_a = map(meta.servo_a, actuator);
  meta.hand_a = meta.hand_a.map((row) => map(row, actuator));
  meta.hand_q = meta.hand_q.map((row) => map(row, q));
  collision.driven_q = map(collision.driven_q, q);
  collision.driven_v = map(collision.driven_v, v);
  collision.followers = collision.followers.map(([e, a, b, c, d, ...rest]) => [
    eq[e],
    q[a],
    q[b],
    v[c],
    v[d],
    ...rest,
  ]);

  const unnamed = new Map(),
    names = model.names,
    addresses = model.name_geomadr,
    owners = model.geom_bodyid;
  for (let i = model.ngeom - 1; i >= 0; i--) {
    if (names[addresses[i]]) continue;
    const id = owners[i];
    if (!unnamed.has(id)) unnamed.set(id, []);
    unnamed.get(id).push(i);
  }
  const geom = geoms.map((key) =>
    typeof key === 'string' ? mj.mj_name2id(model, 5, key) : unnamed.get(body[key])?.pop(),
  );
  meta.staticGeoms = [];
  for (let i = 0; i < geom.length; i++) {
    const id = geom[i];
    if (id == null || id < 0) meta.staticGeoms.push({ index: i });
    else if (model.geom_bodyid[id] === 0 && model.geom_type[id] !== 0) {
      const initial = meta.layout.world?.[i];
      const pose = [
        ...model.geom_pos.slice(id * 3, id * 3 + 3),
        ...model.geom_quat.slice(id * 4, id * 4 + 4),
      ];
      if (initial?.some((n, j) => Math.abs(n - pose[j]) > 1e-7))
        meta.staticGeoms.push({ index: i, initial, pose });
    }
  }
  collision.robot = scatter(Array(model.ngeom).fill(false), geom, collision.robot);
  for (const [key, values] of Object.entries(meta.collision_masks)) {
    const indices = key.startsWith('geom_') ? geom : key.startsWith('pair_') ? pair : null;
    if (indices) meta.collision_masks[key] = scatter(Array.from(model[key]), indices, values);
  }
  delete meta.layout;
  return { body, geom, q, v };
}

export function bindModel(mj, model, meta) {
  if (meta.bindings) {
    const resolved = resolveReferences(mj, model, meta.bindings);
    for (const [key, value] of Object.entries(resolved)) {
      if (key in meta) throw Error('Reserved metadata key ' + key);
      meta[key] = value;
    }
    delete meta.bindings;
  }
  if (meta.layout) remapLayout(mj, model, meta);
}

export function bindWorld(mj, model, { meta: source }, instances, extension) {
  const meta = structuredClone(source);
  if (!source.layout) {
    const range = (count) => Array.from({ length: count }, (_, i) => i);
    return bindTools(
      mj,
      model,
      meta,
      { body: range(model.nbody), geom: range(model.ngeom), q: range(model.nq), v: range(model.nv) },
      instances,
      extension,
    );
  }
  const indices = remapLayout(mj, model, meta, true);
  meta.staticGeoms = meta.staticGeoms.filter(({ index }) => index < (source.layout.world?.length ?? 0));
  const render = source.render_bodies ?? indices.body.map((_, i) => i);
  const visualBodies = [];
  indices.body.forEach((id, i) => {
    visualBodies[render[i]] = id;
  });
  meta.visualBodies = visualBodies;
  meta.sharedGeoms = new Set(indices.geom);
  meta.visualGeoms = indices.geom;
  const roots = new Set(instances.map((r) => r.base));
  const links = new Uint8Array(model.nbody);
  for (let i = 1; i < links.length; i++) links[i] = roots.has(i) || links[model.body_parentid[i]];
  meta.collision_meta.robot = Array.from(model.geom_bodyid, (id) => !!links[id]);
  meta.render_bodies = Array.from({ length: model.nbody }, (_, i) => i);
  meta.renderCount = model.nbody;
  for (const skin of meta.skin) for (const bone of skin.bones) bone.body = indices.body[bone.body];
  return bindTools(mj, model, meta, indices, instances, extension);
}

function fingerContacts(mj, model, instance, tips) {
  const result = [
    [[], []],
    [[], []],
  ];
  const gripper = instance.end_effector === 'gripper';
  const prefix = instance.id + '/';
  for (let i = 0; i < model.ngeom; i++) {
    if (!model.geom_contype[i]) continue;
    const name = gripper ? mj.mj_id2name(model, 5, i) : mj.mj_id2name(model, 1, model.geom_bodyid[i]);
    if (!name?.startsWith(prefix)) continue;
    for (const [s, side] of ['left', 'right'].entries()) {
      if (gripper) {
        for (const [j, finger] of ['left', 'right'].entries()) {
          const base = prefix + side + '/dm_' + side + '_gripper_' + finger + '_finger';
          if (
            name.startsWith(base) &&
            (tips || name === base + '_collision' || name.startsWith(base + '_shank_'))
          )
            result[s][j].push(i);
        }
      } else if (!tips || name.endsWith('_tip_sensor_frame')) {
        const base = prefix + side + '/' + side[0];
        if (name.startsWith(base + '_thumb_')) result[s][0].push(i);
        if (name.startsWith(base + '_index_finger_')) result[s][1].push(i);
      }
    }
  }
  return result;
}

function bindTools(mj, model, meta, indices, instances, extension) {
  const tools = instances.flatMap((instance) => {
    if (extension.supportsTool?.(instance) === false) return [];
    const prefix = instance.id + '/';
    const body = (name) => mj.mj_name2id(model, 1, prefix + name);
    return [{ ...instance, body, fingers: (tips) => fingerContacts(mj, model, instance, tips) }];
  });
  meta.dt = model.opt.timestep;
  meta.gripperSides = tools.flatMap((r) => r.wrists.map(() => r.end_effector === 'gripper'));
  meta.wrists = tools.flatMap((r) => r.wrists);
  meta.hand_a = tools.flatMap((r) => r.hand_a);
  meta.hand_q = tools.flatMap((r) => r.hand_q);
  const scoped = (refs, id) => {
    if (Array.isArray(refs)) return refs.map((item) => scoped(item, id));
    if (!refs || typeof refs !== 'object') return refs;
    if (refs.$mj) return { ...refs, name: id + '/' + refs.name };
    return Object.fromEntries(Object.entries(refs).map(([k, v]) => [k, scoped(v, id)]));
  };
  extension.bind?.(meta, indices, tools, scoped, model);
  if (meta.bindings) {
    bindModel(mj, model, meta);
  }
  delete meta.collision_masks;
  return meta;
}
