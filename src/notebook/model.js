export const defaultTargetSite = (meta) => meta.sites.right_hand_site ?? Object.values(meta.sites).find((site) => site >= 0) ?? meta.sites.right_wrist;

export function applicationMetadata(mj, runtime) {
  const { model, data, meta } = runtime;
  const names = (type, count) => Array.from({ length: count }, (_, i) => mj.mj_id2name(model, type, i));
  const joints = names(3, model.njnt), sites = names(6, model.nsite);
  const controlled = meta.controlled_q.map((q) => Array.from(model.jnt_qposadr).indexOf(q));
  const siteMap = Object.fromEntries(sites.map((name, id) => [name, id]));
  for (const side of ['left', 'right']) if (siteMap[`${side}_hand_site`] === undefined && siteMap[`${side}_tcp`] !== undefined) siteMap[`${side}_hand_site`] = siteMap[`${side}_tcp`];
  return {
    ...meta, home: meta.controlled_q.map((q) => data.qpos[q]), joints: controlled.map((j) => joints[j]),
    end_effector: meta.hand_q?.every((joints) => joints.length > 0) ? (meta.grippers ? 'gripper' : 'wuji_hand2') : null,
    qadr: meta.controlled_q, dofs: controlled.map((j) => model.jnt_dofadr[j]),
    groups: Object.fromEntries([['right_arm', 'right_'], ['left_arm', 'left_'], ['waist', 'waist_']].map(([group, prefix]) => [group, controlled.flatMap((j, i) => joints[j].startsWith(prefix) ? [i] : [])])),
    lower: controlled.map((j) => model.jnt_range[j * 2]), upper: controlled.map((j) => model.jnt_range[j * 2 + 1]),
    sites: siteMap,
    body_parents: Array.from(model.body_parentid), site_bodies: Array.from(model.site_bodyid), site_positions: sites.map((_, i) => Array.from(model.site_pos.slice(i * 3, i * 3 + 3))),
    site_quaternions: sites.map((_, i) => Array.from(model.site_quat.slice(i * 4, i * 4 + 4))),
    render_bodies: Array.from({ length: model.nbody }, (_, i) => i), cameras: Object.fromEntries(names(7, model.ncam).map((name, id) => [name, { id, fov: model.cam_fovy[id] }])),
  };
}
