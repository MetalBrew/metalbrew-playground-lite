import { Tensor } from 'onnxruntime-web/wasm';
import { loadModels } from '../../simulation/engine.js';
import { createInference } from '../../simulation/robot-inference.js';

// The same robot-only query model is used in SIM and REAL. It never reads live prop poses.
export async function createWorkcell(mj, downloads, environment, meta) {
  const weights = `scenes/${environment.scene}/parts.onnx`;
  const [[bytes], net] = await Promise.all([
    downloads.load([environment.model]),
    environment.detector && createInference(downloads, downloads.load([weights]).then(([raw]) => raw)),
  ]);
  const [m] = loadModels(mj, bytes, environment.model);
  const d = new mj.MjData(m), jp = new mj.DoubleBuffer(3 * m.nv), jr = new mj.DoubleBuffer(3 * m.nv);
  const names = [], robot = [], hands = [[], []], proxies = [];
  const tools = ['right', 'left'].map((side) => mj.mj_name2id(m, 1, `${side}/dm_${side}_gripper_base`));
  for (let g = 0; g < m.ngeom; g++) {
    names[g] = mj.mj_id2name(m, 5, g) || mj.mj_id2name(m, 1, m.geom_bodyid[g]);
    if (!meta.collision_meta.robot[g]) {
      m.geom_contype[g] = m.geom_conaffinity[g] = 0;
      if (m.geom_type[g] === 6) proxies.push(g);
    } else if (m.geom_contype[g] || m.geom_conaffinity[g]) {
      robot.push(g);
      if (names[g].startsWith('right/')) hands[0].push(g);
      if (names[g].startsWith('left/')) hands[1].push(g);
    }
  }
  const [obstacle, load] = proxies;
  let xyz, mat, radius;
  const contact = (a, b) => {
    const i = a * 3, j = b * 3;
    return (xyz[i] - xyz[j]) ** 2 + (xyz[i + 1] - xyz[j + 1]) ** 2 + (xyz[i + 2] - xyz[j + 2]) ** 2 <= (radius[a] + radius[b]) ** 2
      && mj.mj_geomDistance(m, d, a, b, .0001, null) <= 0;
  };
  function proxy(g, shape, center, rotation) {
    m.geom_type[g] = shape.ball ? 2 : 6;
    m.geom_size.set(shape.h, g * 3);
    radius[g] = Math.hypot(...shape.h);
    xyz.set(center, g * 3);
    mat.set(rotation, g * 9);
  }
  function pose(side) {
    const b = tools[side], r = d.xmat.slice(b * 9, b * 9 + 9);
    const p = Array.from(d.xpos.slice(b * 3, b * 3 + 3), (v, i) =>
      v + .14625 * r[3 * i] + (side ? .023 : -.023) * r[3 * i + 1] - .00022 * r[3 * i + 2]);
    return { p, r };
  }
  let world = [], carried = [], targets;
  const fingers = new Map();
  hands.forEach((arm, s) => { for (const g of arm) if (names[g].includes('finger')) fingers.set(g, s); });
  function hit() {
    mj.mj_kinematics(m, d);
    mj.mj_comPos(m, d);
    mj.mj_collision(m, d);
    xyz = d.geom_xpos; mat = d.geom_xmat; radius = m.geom_rbound;
    if (d.ncon) {
      const contacts = d.contact;
      try {
        for (let i = 0; i < d.ncon; i++) {
          const c = contacts.get(i), a = c.geom1, b = c.geom2;
          c.delete();
          if (meta.collision_meta.robot[a] && meta.collision_meta.robot[b]) return [names[a], names[b]];
        }
      } finally { contacts.delete(); }
    }
    for (const a of hands[0]) for (const b of hands[1]) if (contact(a, b)) return [names[a], names[b]];
    for (const item of world) {
      proxy(obstacle, item, item.center, item.rotation);
      for (const g of robot) {
        if (targets[fingers.get(g)] === item.id) continue;
        if (contact(g, obstacle)) return [names[g], item.id];
      }
    }
    if (carried.length) {
      const moved = [];
      for (const piece of carried) {
        const { p, r } = pose(piece.side);
        const v = piece.center, a = piece.rotation;
        const center = p.map((x, i) => x + r[3*i]*v[0] + r[3*i+1]*v[1] + r[3*i+2]*v[2]);
        const rotation = a.map((_, k) => {
          const i = k - k % 3, j = k % 3;
          return r[i]*a[j] + r[i+1]*a[j+3] + r[i+2]*a[j+6];
        });
        proxy(load, piece, center, rotation);
        for (const g of hands[1 - piece.side]) if (contact(load, g)) return [piece.id, names[g]];
        for (const item of [...world, ...moved]) {
          if (item.side === piece.side) continue;
          proxy(obstacle, item, item.center, item.rotation);
          if (contact(load, obstacle)) return [piece.id, item.id];
        }
        moved.push({ ...piece, center, rotation });
      }
    }
    return null;
  }
  return {
    limits: () => [meta.home, meta.lower, meta.upper].map(values => Array.from(values)),
    async detect(image) {
      const input = new Tensor('float32', Float32Array.from(image.toJs()), [1, 3, 320, 320]);
      const result = await net.run({ [net.inputNames[0]]: input });
      return result[net.outputNames[0]].data;
    },
    camera(name, joints) {
      const id = meta.cameras[name].id;
      const q = joints.toJs();
      meta.qadr.forEach((j, i) => { d.qpos[j] = q[i]; });
      mj.mj_kinematics(m, d);
      mj.mj_camlight(m, d);
      return [...d.cam_xpos.slice(3*id, 3*id+3), ...d.cam_xmat.slice(9*id, 9*id+9), meta.cameras[name].fov];
    },
    tool(side, joints) {
      const q = joints.toJs();
      meta.qadr.forEach((j, i) => { d.qpos[j] = q[i]; });
      mj.mj_kinematics(m, d);
      mj.mj_comPos(m, d);
      const { p, r } = pose(side);
      mj.mj_jac(m, d, jp, jr, p, tools[side]);
      const J = [jp.GetView(), jr.GetView()].flatMap((a) =>
        [0, 1, 2].flatMap((axis) => meta.dofs.slice(3 + 7 * side, 10 + 7 * side).map((v) => a[axis * m.nv + v])));
      return [...p, ...r, ...J];
    },
    configure(spec) {
      ({ world, carried, targets } = JSON.parse(spec));
      if (carried.length) world = world.filter((item) => !carried.some((part) => part.id === item.id));
    },
    collision(joints, grip) {
      const q = joints.toJs(), jaw = grip.toJs();
      meta.qadr.forEach((j, i) => { d.qpos[j] = q[i]; });
      meta.hand_q.forEach(([j], i) => { d.qpos[j] = jaw[i]; });
      for (const [, follower, driver, , , , offset, scale] of meta.collision_meta.followers) {
        d.qpos[follower] = offset + scale * d.qpos[driver];
      }
      return hit()?.join(' × ');
    },
  };
}

// A fixture is a table-top mocap root. Keep its hinged children attached and
// apply the same rigid transform to separate roots (e.g. the coffee nozzle).
export function fixtureDrag(mj, runtime, meta) {
  const { model, data, extension } = runtime;
  const groups = new Map();
  meta.fixtures = [];
  for (let b = 1; b < model.nbody; b++) {
    const id = model.body_mocapid[b];
    if (id < 0 || !mj.mj_id2name(model, 1, b)?.startsWith('objects/')) continue;
    meta.fixtures.push(b);
    groups.set(b, [id]);
  }
  for (const names of extension.fixtureGroups ?? []) {
    const roots = names.map((name) => mj.mj_name2id(model, 1, 'objects/' + name));
    const ids = roots.map((b) => model.body_mocapid[b]);
    for (const b of roots) groups.set(b, ids);
  }
  let anchor;
  return {
    get active() { return !!anchor; },
    set(value) {
      if (!value) { anchor = null; return; }
      const ids = groups.get(value.body);
      if (!ids) return;
      if (!anchor) {
        anchor = { point: value.point, start: data.mocap_pos.slice(), rotation: data.mocap_quat.slice() };
      }
      const { start, rotation, point } = anchor;
      const x = start[3*ids[0]], y = start[3*ids[0]+1];
      const dx = value.rotate ? 0 : value.target[0] - point[0];
      const dy = value.rotate ? 0 : value.target[1] - point[1];
      const a = value.rotate || 0, c = Math.cos(a), s = Math.sin(a);
      for (const id of ids) {
        const i = 3*id, j = 4*id;
        const u = start[i] - x, v = start[i+1] - y;
        data.mocap_pos[i] = x + dx + c*u - s*v;
        data.mocap_pos[i+1] = y + dy + s*u + c*v;
        const yaw = Math.atan2(rotation[j+3], rotation[j]) + a/2;
        data.mocap_quat.set([Math.cos(yaw), 0, 0, Math.sin(yaw)], j);
      }
      return true;
    },
  };
}
