import { visitSelfContacts } from '../simulation/self-contact.js';

const maxStep = 0.025;
const tolerance = 0.001;

export function checkPath(mj, slot, addresses, path, rua) {
  const { model, query, data } = slot.context;
  const pose = query.qpos;
  pose.set(data.qpos);
  const missing = new Set();
  for (let i = 0; i < addresses.length; i++) {
    if (Number.isFinite(path[0][i])) pose[addresses[i]] = path[0][i];
    else missing.add(addresses[i]);
  }
  const unknown = new Set();
  if (missing.size) {
    for (let j = 0; j < model.njnt; j++)
      if (missing.has(model.jnt_qposadr[j])) unknown.add(model.jnt_bodyid[j]);
    for (const body of slot.bodies) if (unknown.has(model.body_parentid[body])) unknown.add(body);
  }
  const bodies = model.geom_bodyid;
  const belongs = (g) => slot.bodies.has(bodies[g]) && !unknown.has(bodies[g]);
  const contacts = (visit) => {
    if (rua && slot.jaws) for (const update of slot.jaws) update(pose);
    return visitSelfContacts(mj, model, query, belongs, rua ? -tolerance : 0, visit);
  };
  let initial = new Map();
  const key = (a, b) => Math.min(a, b) * model.ngeom + Math.max(a, b);
  if (rua)
    contacts(({ geom1, geom2, dist }) => {
      const id = key(geom1, geom2);
      initial.set(id, Math.min(dist, initial.get(id) ?? 0));
    });
  const name = (g) => mj.mj_id2name(model, 1, bodies[g]) || 'geom ' + g;
  for (let segment = 1; segment < path.length; segment++) {
    const a = path[segment - 1],
      b = path[segment];
    const changed = [];
    let count = 1;
    for (let i = 0; i < a.length; i++) {
      if (a[i] === b[i] || missing.has(addresses[i])) continue;
      if (!Number.isFinite(b[i])) return 'Nonfinite motion target';
      changed.push(i);
      count = Math.max(count, Math.ceil(Math.abs(b[i] - a[i]) / maxStep));
    }
    if (count > 10000) return 'Motion segment exceeds 250 radians. Check the joint units.';
    for (let step = 1; step <= count; step++) {
      for (const i of changed) pose[addresses[i]] = a[i] + (b[i] - a[i]) * (step / count);
      let error;
      const remaining = initial.size ? new Map() : null;
      contacts(({ geom1, geom2, dist }) => {
        const id = key(geom1, geom2);
        if (remaining && dist >= initial.get(id) - 1e-7) {
          remaining.set(id, Math.min(dist, remaining.get(id) ?? 0));
          return;
        }
        error = `Self-collision: ${name(geom1)} / ${name(geom2)} (${(-dist * 1000).toFixed(1)} mm overlap, segment ${segment}/${path.length - 1}, sample ${step}/${count}). Revise the target or add a waypoint.`;
        return false;
      });
      if (error) return error;
      if (remaining) initial = remaining;
    }
  }
  return '';
}
