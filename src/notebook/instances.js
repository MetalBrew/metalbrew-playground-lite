export function instanceMetadata(mj, model, profile, spec, source) {
  const prefix = spec.id + '/';
  function lookup(type, name) {
    const id = mj.mj_name2id(model, type, prefix + name);
    if (id < 0) throw Error('Missing ' + prefix + name);
    return id;
  }
  function names(type, count) {
    const result = {};
    for (let i = 0; i < count; i++) {
      const name = mj.mj_id2name(model, type, i);
      if (name?.startsWith(prefix)) result[name.slice(prefix.length)] = i;
    }
    return result;
  }
  const lift = spec.model === 'semi_lv1_lift';
  if (lift && source?.lift) profile = source;
  const joints = profile.joints.filter(
    (name) => !name.startsWith('head_') || mj.mj_name2id(model, 3, prefix + name) >= 0,
  );
  const ids = joints.map((name) => lookup(3, name));
  const pick = (key) => joints.map((name) => profile[key][profile.joints.indexOf(name)]);
  const sides = ['left', 'right'];
  const actuators = names(mj.mjtObj.mjOBJ_ACTUATOR.value, model.nu);
  const hand_a = sides.map((side) =>
    Object.keys(actuators)
      .filter((name) => name.startsWith(side + '/'))
      .map((name) => actuators[name]),
  );
  const hand_q = hand_a.map((list) => list.map((id) => model.jnt_qposadr[model.actuator_trnid[2 * id]]));
  const hand_limits = hand_a.map((list) =>
    list.map((id) => Array.from(model.actuator_ctrlrange.slice(2 * id, 2 * id + 2))),
  );
  const cameras = Object.fromEntries(
    Object.entries(names(7, model.ncam)).map(([name, id]) => [name, { id, fov: model.cam_fovy[id] }]),
  );
  const station = !lift && source?.controlled_q;
  const addresses = new Set(hand_q.flat());
  const feedback = [];
  for (const [name, j] of Object.entries(names(3, model.njnt))) {
    const q = model.jnt_qposadr[j];
    if (ids.includes(j) || addresses.has(q)) feedback.push({ name, q, slide: model.jnt_type[j] === 2 });
  }
  const geoms = [];
  if (source?.layout && spec.effector === (source.grippers ? 'gripper' : 'hand')) {
    const local = names(5, model.ngeom);
    source.layout.geoms.forEach((name, i) => {
      if (typeof name === 'string' && Object.hasOwn(local, name)) geoms.push([i, local[name]]);
    });
  }
  return {
    id: spec.id,
    color: spec.color,
    geoms,
    feedback,
    mode: lift ? 'dynamics' : 'workcell',
    robot: spec.model,
    robotName: lift ? profile.robotName : 'Semi-MetalBrew-LV1',
    nq: model.nq,
    nv: model.nv,
    dt: model.opt.timestep,
    base: lookup(1, 'base_link'),
    lift: lift
      ? {
          ...profile.lift,
          actuator: lookup(mj.mjtObj.mjOBJ_ACTUATOR.value, 'lift'),
          qadr: model.jnt_qposadr[lookup(3, 'lift_joint')],
        }
      : null,
    qadr: ids.map((id) => model.jnt_qposadr[id]),
    dofs: ids.map((id) => model.jnt_dofadr[id]),
    joints,
    gains: station ? source.gains : pick('gains'),
    torque_limits: station ? joints.map((name) => source.torque_limits[name]) : pick('torque_limits'),
    joint_targets: station ? source.joint_targets : pick('joint_targets'),
    home: station ? source.controlled_q.map((i) => source.initial.qpos[i]) : pick('home'),
    speed: station ? source.collision_meta.speed : null,
    handHome:
      station && source.grippers === (spec.effector === 'gripper')
        ? source.hand_commands.flat()
        : hand_a.flat().map(() => 0),
    lower: ids.map((id) => model.jnt_range[2 * id]),
    upper: ids.map((id) => model.jnt_range[2 * id + 1]),
    groups: Object.fromEntries(
      Object.entries(profile.groups).map(([name, group]) => [name, group.filter((i) => i < joints.length)]),
    ),
    hand_a,
    hand_q,
    hand_limits,
    end_effector: { hand: 'wuji_hand2', gripper: 'gripper' }[spec.effector] ?? null,
    wrists: sides.map((side) => lookup(1, side + '_wrist_pitch_link')),
    sites: { ...names(6, model.nsite), left_wrist: -1, right_wrist: -2 },
    cameras,
  };
}

export function transferJoints(mj, from, to) {
  const { model, data } = to;
  for (let j = 0; j < model.njnt; j++) {
    let k;
    if (model.names[model.name_jntadr[j]]) {
      k = mj.mj_name2id(from.model, 3, mj.mj_id2name(model, 3, j));
    } else {
      const body = model.jnt_bodyid[j];
      const source = mj.mj_name2id(from.model, 1, mj.mj_id2name(model, 1, body));
      const local = j - model.body_jntadr[body];
      if (source < 0 || from.model.body_jntnum[source] <= local) continue;
      k = from.model.body_jntadr[source] + local;
      if (from.model.names[from.model.name_jntadr[k]]) continue;
    }
    if (k < 0 || from.model.jnt_type[k] !== model.jnt_type[j]) continue;
    for (const [addresses, values] of [
      ['jnt_qposadr', 'qpos'],
      ['jnt_dofadr', 'qvel'],
    ]) {
      const start = from.model[addresses][k],
        end = from.model[addresses][k + 1] ?? from.data[values].length;
      data[values].set(from.data[values].subarray(start, end), model[addresses][j]);
    }
  }
  for (let j = 0; j < model.nu; j++) {
    const name = mj.mj_id2name(model, mj.mjtObj.mjOBJ_ACTUATOR.value, j);
    const k = name && mj.mj_name2id(from.model, mj.mjtObj.mjOBJ_ACTUATOR.value, name);
    if (name && k >= 0) data.ctrl[j] = from.data.ctrl[k];
  }
  for (const key of ['mocap_pos', 'mocap_quat'])
    if (data[key].length === from.data[key].length) data[key].set(from.data[key]);
  data.time = from.data.time;
  mj.mj_forward(model, data);
}
