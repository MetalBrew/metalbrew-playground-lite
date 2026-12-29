export const robotModels = {
  semi_lv1: { name: 'LV1', effectors: ['gripper', 'hand'] },
  semi_lv1_lift: { name: 'LV1 Lift', effectors: ['gripper'] },
};

export function canChangeEffector(status) {
  return !status?.task && ['IDLE', 'STBY'].includes(status?.state);
}

const colors = {
  Cyan: '#25c5ce',
  Amber: '#ffad32',
  Violet: '#9974f5',
  Coral: '#f86b62',
  Mint: '#52ce94',
  Azure: '#448bff',
  Rose: '#ef72ad',
  Lime: '#b1d548',
  Iris: '#6264da',
  Copper: '#d78353',
  Pearl: '#dedfea',
  Slate: '#697891',
};

export function newIdentity(robots) {
  const available = Object.entries(colors).filter(
    ([id, color]) =>
      !robots.some((r) => r.id.toLowerCase() === id.toLowerCase() || r.color.toLowerCase() === color),
  );
  if (available.length) {
    const [id, color] = available[Math.floor(Math.random() * available.length)];
    return { id, color };
  }
  for (;;) {
    const hex = Math.floor(Math.random() * 0x1000000)
      .toString(16)
      .padStart(6, '0');
    const id = 'Hue_' + hex,
      color = '#' + hex;
    if (!robots.some((r) => r.id === id || r.color.toLowerCase() === color)) return { id, color };
  }
}

export function layout(settings) {
  if ('effectors' in settings || 'effector' in settings)
    throw Error('Configure effector on robots[] in playground.json');
  const lift = settings.mode === 'dynamics';
  const defaults = {
    id: 'Cyan',
    model: lift ? 'semi_lv1_lift' : 'semi_lv1',
  };
  if (settings.robots !== undefined && !Array.isArray(settings.robots)) throw Error('Expected a robot list');
  const ids = new Set();
  return (settings.robots ?? [defaults]).map((item) => {
    const {
      id,
      model = defaults.model,
      effector = 'gripper',
      pos,
      quat,
      color = Object.hasOwn(colors, id)
        ? colors[id]
        : Object.values(colors)[ids.size % Object.keys(colors).length],
    } = item;
    if (typeof id !== 'string' || !/^[a-zA-Z][\w-]*$/.test(id) || ids.has(id))
      throw Error('Invalid or duplicate robot ID: ' + id);
    ids.add(id);
    if (!robotModels[model]?.effectors?.includes(effector))
      throw Error('Unsupported robot: ' + model + '/' + effector);
    if (!/^#[a-f0-9]{6}$/i.test(color)) throw Error('Invalid robot color: ' + id);
    for (const [values, length] of [
      [pos, 3],
      [quat, 4],
    ]) {
      if (
        values !== undefined &&
        (!Array.isArray(values) || values.length !== length || !values.every(Number.isFinite))
      )
        throw Error('Invalid pose: ' + id);
    }
    if (quat && !Math.hypot(...quat)) throw Error('Invalid quaternion');
    return { id, model, effector, color, pos, quat };
  });
}

export function editLayout(settings, edit, bounds = []) {
  const robots = layout(settings);
  const index = robots.findIndex((r) => r.id === edit.id);
  if (edit.action === 'add') {
    const next = { model: settings.mode === 'dynamics' ? 'semi_lv1_lift' : 'semi_lv1', ...edit };
    delete next.action;
    const identity = newIdentity(robots);
    next.id ||= identity.id;
    next.color ??=
      Object.hasOwn(colors, next.id) && !robots.some((r) => r.color === colors[next.id])
        ? colors[next.id]
        : identity.color;
    if (!next.pos) {
      const regions = [
        ...bounds,
        ...robots.map((robot) => {
          const y = robot.pos?.[1] ?? 0;
          return [y - 0.7, y + 0.7];
        }),
      ];
      const nearest = (direction) => {
        let y = 0;
        const spans = regions
          .map(([lo, hi]) => (direction > 0 ? [lo, hi] : [-hi, -lo]))
          .sort((a, b) => a[0] - b[0]);
        for (const [lo, hi] of spans) {
          if (lo >= y + 0.7) break;
          y = Math.max(y, hi + 0.7);
        }
        return y;
      };
      const left = nearest(1),
        right = nearest(-1);
      next.pos = [0, left <= right ? left : -right, next.model === 'semi_lv1' ? 0.72 : 0];
    }
    robots.push(next);
  } else if (index < 0) throw Error('Unknown robot: ' + edit.id);
  else if (edit.action === 'remove') robots.splice(index, 1);
  else if (edit.action === 'edit') {
    const robot = robots[index];
    const { name: id = robot.id, model = robot.model, effector = robot.effector } = edit;
    if (robot.pos && model !== robot.model) {
      const [x, y, z] = robot.pos;
      robot.pos = [x, y, z + (model === 'semi_lv1' ? 0.72 : -0.72)];
    }
    Object.assign(robot, { id, model, effector });
  } else if (edit.action === 'place') Object.assign(robots[index], edit);
  else throw Error('Unknown scene operation');
  const next = { ...settings, robots: layout({ ...settings, robots }) };
  const changingId = edit.action === 'remove' || (edit.action === 'edit' && edit.name);
  if (changingId && Object.hasOwn(settings.ruaCapabilities ?? {}, edit.id)) {
    const { [edit.id]: options, ...others } = settings.ruaCapabilities;
    if (edit.action === 'edit') others[edit.name] = options;
    if (Object.keys(others).length) next.ruaCapabilities = others;
    else delete next.ruaCapabilities;
  }
  if (changingId && settings.cameras) {
    next.cameras = settings.cameras.map((camera) => {
      if (!camera.robots) return camera;
      const robots = camera.robots.flatMap((id) =>
        id !== edit.id ? [id] : edit.action === 'edit' ? [edit.name] : [],
      );
      return { ...camera, robots };
    });
  }
  return next;
}
