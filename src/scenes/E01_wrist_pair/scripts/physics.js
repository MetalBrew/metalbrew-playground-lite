// Only align a manually moved tag when its grip is near the matching open jaw.
// After insertion the card is supported by physical contacts alone.
export function reset(world) {
  world.lastPose = null;
}

export function beforeStep({ data, meta, instances, lastPose }) {
  if (!lastPose || meta.object_q.length !== 14) return;
  for (const side of [0, 1]) {
    const start = meta.object_q[side * 7];
    const pose = data.qpos.subarray(start, start + 7);
    if (!pose.some((x, i) => Math.abs(x - lastPose[side * 7 + i]) > 1e-5)) continue;
    for (const arm of instances) {
      if (arm.end_effector !== 'gripper') continue;
      const drive = data.qpos[arm.hand_q[side][0]];
      if (drive < 1.87 || drive > 1.93) continue;
      const tcp = 3 * arm.sites[side ? 'right_tcp' : 'left_tcp'];
      const position = data.site_xpos.subarray(tcp, tcp + 3);
      if (Math.hypot(...position.map((v, i) => v - pose[i])) > 0.035) continue;
      const wrist = 4 * arm.wrists[side];
      pose.set(position);
      pose.set(data.xquat.subarray(wrist, wrist + 4), 3);
      break;
    }
  }
}

export function step(world) {
  const { object_q: q } = world.meta;
  if (q.length !== 14) return;
  world.lastPose ??= new Float64Array(14);
  for (let i = 0; i < q.length; i++) world.lastPose[i] = world.data.qpos[q[i]];
}
