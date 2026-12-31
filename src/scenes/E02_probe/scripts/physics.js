// Align only on a manual Move near the open right jaw. After insertion the
// probe is a free body. The printed lips and contact friction carry it.
export function reset(world) {
  world.lastPose = null;
}

export function beforeStep({ data, meta, instances, lastPose }) {
  if (!lastPose || meta.object_q.length !== 7) return;
  const start = meta.object_q[0];
  const pose = data.qpos.subarray(start, start + 7);
  if (!lastPose.some((x, i) => Math.abs(x - pose[i]) > 1e-5)) return;
  for (const arm of instances) {
    if (arm.end_effector !== 'gripper') continue;
    const drive = data.qpos[arm.hand_q[1][0]];
    if (drive < 1.87 || drive > 1.93) continue;
    const tcp = 3 * arm.sites.right_tcp;
    const position = data.site_xpos.subarray(tcp, tcp + 3);
    if (Math.hypot(...position.map((v, i) => v - pose[i])) > 0.035) continue;
    const wrist = 4 * arm.wrists[1];
    pose.set(position);
    pose.set(data.xquat.subarray(wrist, wrist + 4), 3);
    break;
  }
}

export function step(world) {
  const q = world.meta.object_q[0];
  if (q == null) return;
  world.lastPose ??= new Float64Array(7);
  world.lastPose.set(world.data.qpos.subarray(q, q + 7));
}
