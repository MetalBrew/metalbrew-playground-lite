export function reset({ meta, data: { qpos } }) {
  const { object_q: q } = meta;
  if (q.length !== 14) return;
  for (const axis of [0, 1]) {
    const a = q[axis],
      b = q[axis + 7];
    qpos[a] += (Math.random() - 0.5) * 0.02;
    qpos[b] += (Math.random() - 0.5) * 0.02;
  }
}
