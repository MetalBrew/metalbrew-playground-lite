export const travel = 2.5290127834954;
export const closed = [0.8, 0, 0.8, 0.8, ...Array(4).fill([1.55, 0, 0.97, 1.2]).flat()];
const fingers = ['thumb', 'index_finger', 'middle_finger', 'ring_finger', 'pinky'];
export const tools = ['right', 'left'].map((side) => ({
  drive: `dm_${side}_gripper_drive_joint`,
  hand: fingers.flatMap((digit, i) =>
    (i ? ['mcp_flex', 'mcp_abd', 'pip', 'dip'] : ['cmc_flex', 'cmc_abd', 'mcp', 'ip']).map(
      (axis) => `${side}/${side[0]}_${digit}_${axis}`,
    ),
  ),
}));

// Older archives can replace either hand's 20 columns with one gripper angle.
export function sourceModel(names, robot) {
  const target = robot.joint_names;
  if (target.length === names.length && target.every((name, i) => name === names[i])) return robot;
  const expected = target.filter((name) => !name.includes('/'));
  for (const { drive, hand } of tools) expected.push(...(names.includes(drive) ? [drive] : hand));
  if (expected.length !== names.length || expected.some((name, i) => name !== names[i])) return null;
  const columns = names.map((name) => target.indexOf(name));
  const map = (values, fallback) => columns.map((i) => (i < 0 ? fallback : values[i]));
  return {
    id: robot.id,
    version: robot.version,
    joint_names: names,
    home: map(robot.home, 0),
    lower: map(robot.lower, 0),
    upper: map(robot.upper, travel),
  };
}

export function adaptFrames(names, angles, robot) {
  const source = sourceModel(names, robot);
  if (!source) return null;
  if (source === robot) return angles;
  const target = robot.joint_names;
  const frames = angles.length / names.length;
  const result = new Float64Array(frames * target.length);
  const columns = target.map((name) => {
    const column = names.indexOf(name);
    if (column >= 0) return (offset) => angles[offset + column];
    const { drive, hand } = tools.find((tool) => tool.hand.includes(name));
    const motor = names.indexOf(drive),
      scale = closed[hand.indexOf(name)] / travel;
    return (offset) => angles[offset + motor] * scale;
  });
  for (let frame = 0; frame < frames; frame++)
    for (let j = 0; j < columns.length; j++)
      result[frame * columns.length + j] = columns[j](frame * names.length);
  return result;
}
