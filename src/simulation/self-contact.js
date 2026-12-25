// Only compare geoms on the same robot. The caller chooses the signed contact threshold.
export function visitSelfContacts(mj, model, data, belongs, threshold, visit) {
  mj.mj_kinematics(model, data);
  mj.mj_collision(model, data);
  if (!data.ncon) return true;
  const all = data.contact;
  try {
    for (let i = 0; i < data.ncon; i++) {
      const contact = all.get(i);
      try {
        const { geom1: a, geom2: b } = contact;
        if (a < 0 || b < 0 || contact.dist >= threshold || !belongs(a) || !belongs(b)) continue;
        if (visit(contact) === false) return false;
      } finally {
        contact.delete();
      }
    }
  } finally {
    all.delete();
  }
  return true;
}
