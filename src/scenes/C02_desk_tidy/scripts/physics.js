import { clutter, defaultSeed, separated, seedCount } from './layout.js';

function arrange(runtime, seed, reference) {
  const {
    meta: { desk },
    data,
  } = runtime;
  const poses = reference ? null : (runtime.cluttered ? clutter : separated)(seed);
  for (const [key, { q, v, target }] of Object.entries(desk)) {
    data.qpos.set(reference ? [...target, 1, 0, 0, 0] : poses[key], q);
    data.qpos[q + 2] += (reference ? 0 : desk.journal_1.target[2]) + 0.0001;
    data.qvel.fill(0, v, v + 6);
    data.qacc_warmstart.fill(0, v, v + 6);
  }
  runtime.deskSeed = seed;
  runtime.reference = reference;
  runtime.settled = new Map();
}

export function reset(runtime) {
  runtime.cluttered ??= true;
  arrange(runtime, runtime.deskSeed ?? defaultSeed, false);
}

export function message(runtime, { type, seed, reference, cluttered }) {
  if (type !== 'desk-layout' || !Number.isInteger(seed) || seed < 0 || seed >= seedCount) return;
  runtime.cluttered = cluttered ?? runtime.cluttered ?? true;
  arrange(runtime, seed, reference);
  self.mj.mj_forward(runtime.model, runtime.data);
}

export function transfer(source, target) {
  target.deskSeed = source.deskSeed;
  target.cluttered = source.cluttered;
  target.reference = source.reference;
  target.settled = new Map();
}

function contacts(data, model) {
  const touching = new Set();
  const bodies = model.geom_bodyid;
  const list = data.contact;
  for (let i = 0; i < data.ncon; i++) {
    const c = list.get(i);
    if (c.dist <= 0.0005) {
      const a = bodies[c.geom1],
        b = bodies[c.geom2];
      touching.add(a * model.nbody + b);
      touching.add(b * model.nbody + a);
    }
    c.delete();
  }
  list.delete();
  return (a, b) => touching.has(a * model.nbody + b);
}

export function status({ data, model, meta, deskSeed, cluttered, reference, settled }) {
  const { desk, supports } = meta;
  const p = data.qpos,
    velocity = data.qvel;
  const touches = contacts(data, model);
  const distance = (item, [x, y]) => Math.hypot(p[item.q] - x, p[item.q + 1] - y);
  const yaw = ({ q }) => 2 * Math.atan2(p[q + 6], p[q + 3]);

  function resting({ id, q, v }, support, z) {
    return (
      touches(id, support) &&
      Math.abs(p[q + 2] - z) < 0.005 &&
      Math.hypot(p[q + 4], p[q + 5]) < 0.087 &&
      Math.hypot(velocity[v], velocity[v + 1], velocity[v + 2]) < 0.012 &&
      Math.hypot(velocity[v + 3], velocity[v + 4], velocity[v + 5]) < 0.25
    );
  }

  function count(item, valid) {
    if (!valid) settled.delete(item.id);
    else if (!settled.has(item.id)) settled.set(item.id, data.time);
    return Number(valid && data.time - settled.get(item.id) >= 0.35);
  }

  const trayCenter = data.xpos.subarray(3 * supports.tray, 3 * supports.tray + 2);
  let tray = 0;
  for (const item of [desk.stapler, desk.earbuds, desk.stamp, desk.tape]) {
    const inside =
      Math.abs(p[item.q] - trayCenter[0]) < 0.126 && Math.abs(p[item.q + 1] - trayCenter[1]) < 0.107;
    tray += count(item, inside && resting(item, supports.tray, item.target[2]));
  }

  let drinks = 0;
  for (const item of [desk.flask, desk.coffee]) {
    const onCoaster = [supports.coaster_a, supports.coaster_b].some(
      (id) =>
        distance(item, data.xpos.subarray(3 * id, 3 * id + 2)) <= 0.022 && resting(item, id, item.target[2]),
    );
    drinks += count(item, onCoaster);
  }

  const journals = [desk.journal_1, desk.journal_2, desk.journal_3];
  const stack = [];
  for (const { target } of journals) {
    const base = stack[0];
    const support = stack.at(-1)?.id ?? supports.office;
    const next = journals.find((item) => {
      if (!resting(item, support, target[2])) return false;
      if (!base) return distance(item, desk.journal_1.target) <= 0.035;
      return (
        distance(item, p.subarray(base.q, base.q + 2)) <= 0.016 &&
        Math.abs(Math.sin(yaw(item) - yaw(base))) <= Math.sin(Math.PI / 12)
      );
    });
    if (!next) break;
    stack.push(next);
  }
  let books = 0;
  for (const item of journals) books += count(item, stack.includes(item));
  return { deskSeed, cluttered, reference, tray, drinks, books, sorted: tray + drinks + books };
}
