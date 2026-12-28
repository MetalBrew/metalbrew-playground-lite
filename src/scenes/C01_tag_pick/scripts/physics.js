export function reset({ meta, data: { qpos } }) {
  const { object_q: q } = meta;
  if (q.length !== 14) return;
  // Keep the coaster on the camera side of the lifted cylinder. Swapping
  // their positions puts tag 2 behind the gripper on the second capture.
  for (const axis of [0, 1]) {
    const a = q[axis],
      b = q[axis + 7];
    qpos[a] += (Math.random() - 0.5) * 0.02;
    qpos[b] += (Math.random() - 0.5) * 0.02;
  }
}
