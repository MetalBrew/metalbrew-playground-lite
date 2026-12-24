const pinchAngles = [-0.14257, 0.20982, 1.5611, -0.07328, 0.93858, -0.33774, 1.54618, 1.13664];
const fingers = [
  [1.55, -0.22, 0.97, 1.2],
  [1.55, -0.07, 0.97, 1.2],
  [1.55, 0, 0.97, 1.2],
  [1.55, 0.05, 0.97, 1.2],
];

export function handSkill(side, { pinch = 0, wrap = 0, thumb = [0, 0] }, limits) {
  const values = Array(20).fill(0),
    [x, y] = thumb;
  const extent = (i) => (limits ? Math.max(...limits[i].map(Math.abs)) : 0);
  pinchAngles.forEach((value, i) => {
    values[i] = value * pinch;
  });
  values[0] += x * (side ? -1 : 1) * extent(0);
  values[1] += y * extent(1);
  fingers.forEach((joints, finger) => {
    joints.forEach((value, i) => {
      const index = 4 + finger * 4 + i;
      values[index] += value * wrap * (finger === 0 ? 1 - pinch : 1);
    });
  });
  return limits ? values.map((value, i) => Math.max(limits[i][0], Math.min(limits[i][1], value))) : values;
}

export function handClosure(values) {
  if (values.length === 1) return values[0];
  return Math.max(0, Math.min(1, (values[4] + values[6] + values[7]) / 3.72));
}
