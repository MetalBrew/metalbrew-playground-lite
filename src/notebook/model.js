import { msg } from '../language.js';
export const defaultTargetSite = (meta) => meta.sites.right_hand_site ?? Object.values(meta.sites).find((site) => site >= 0) ?? meta.sites.right_wrist;

export function applicationMetadata(mj, runtime) {
  const { model, data, meta } = runtime;
  const names = (type, count) => Array.from({ length: count }, (_, i) => mj.mj_id2name(model, type, i));
  const joints = names(3, model.njnt), sites = names(6, model.nsite), bodies = names(1, model.nbody);
  const controlled = meta.controlled_q.map((q) => Array.from(model.jnt_qposadr).indexOf(q));
  const siteMap = Object.fromEntries(sites.map((name, id) => [name, id]));
  for (const side of ['left', 'right']) if (siteMap[`${side}_hand_site`] === undefined && siteMap[`${side}_tcp`] !== undefined) siteMap[`${side}_hand_site`] = siteMap[`${side}_tcp`];
  return {
    ...meta, home: meta.controlled_q.map((q) => data.qpos[q]), joints: controlled.map((j) => joints[j]),
    end_effector: meta.hand_q?.every((joints) => joints.length > 0) ? (meta.grippers ? 'gripper' : 'wuji_hand2') : null,
    qadr: meta.controlled_q, dofs: controlled.map((j) => model.jnt_dofadr[j]),
    groups: Object.fromEntries([['right_arm', 'right_'], ['left_arm', 'left_'], ['waist', 'waist_']].map(([group, prefix]) => [group, controlled.flatMap((j, i) => joints[j].startsWith(prefix) ? [i] : [])])),
    lower: controlled.map((j) => model.jnt_range[j * 2]), upper: controlled.map((j) => model.jnt_range[j * 2 + 1]),
    sites: siteMap, bodies: Object.fromEntries(bodies.map((name, id) => [name, id])),
    body_parents: Array.from(model.body_parentid), site_bodies: Array.from(model.site_bodyid), site_positions: sites.map((_, i) => Array.from(model.site_pos.slice(i * 3, i * 3 + 3))),
    site_quaternions: sites.map((_, i) => Array.from(model.site_quat.slice(i * 4, i * 4 + 4))),
    render_bodies: bodies.map((_, i) => i), cameras: Object.fromEntries(names(7, model.ncam).map((name, id) => [name, { id, fov: model.cam_fovy[id] }])),
  };
}
export function targetForSite(data, meta, site, values) {
  const body = meta.site_bodies[site];
  let ancestor = body, side = meta.wrists.indexOf(ancestor);
  while (side < 0 && ancestor > 0) { ancestor = meta.body_parents[ancestor]; side = meta.wrists.indexOf(ancestor); }
  if (side < 0) throw new Error(msg.notebook.siteParent);
  const wrist = meta.wrists[side], R = data.site_xmat.slice(site * 9, site * 9 + 9), p = data.site_xpos.slice(site * 3, site * 3 + 3);
  const W = data.xmat.slice(wrist * 9, wrist * 9 + 9), w = data.xpos.slice(wrist * 3, wrist * 3 + 3);
  const desired = values.slice(3), local = Array.from({ length: 3 }, (_, i) => R[i] * (w[0] - p[0]) + R[3 + i] * (w[1] - p[1]) + R[6 + i] * (w[2] - p[2]));
  const rel = Array.from({ length: 9 }, (_, a) => { const i = Math.floor(a / 3), j = a % 3; return R[i] * W[j] + R[3 + i] * W[3 + j] + R[6 + i] * W[6 + j]; });
  const matrix = [0, 1, 2].map((i) => [...[0, 1, 2].map((j) => desired[i * 3] * rel[j] + desired[i * 3 + 1] * rel[3 + j] + desired[i * 3 + 2] * rel[6 + j]), values[i] + desired[i * 3] * local[0] + desired[i * 3 + 1] * local[1] + desired[i * 3 + 2] * local[2]]);
  return { side, matrix: [...matrix, [0, 0, 0, 1]], body };
}
