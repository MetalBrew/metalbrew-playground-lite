export const presets = [
  { id: 'red-cube-area1', text: '把红色方块放进绿色区域 1。', english: 'Pick up the red cube and place it inside the green rectangle labeled Area 1. Release it there.', condition: { placed: ['red_cube', 'area1'] } },
  { id: 'pink-toy-lift', text: '抓起粉色橡胶玩具并将它举离桌面。', english: 'Pick up the pink rubber toy and hold it above the table.', condition: { lifted: ['pink_toy', .07] } },
  { id: 'red-cube-basket', text: '把红色方块放进蓝绿色篮筐。', english: 'Pick up the red cube and place it inside the teal basket. Release it there.', condition: { placed: ['red_cube', 'basket'] } },
];

function isPlaced(sample, index, zone, height, margin) {
  const point = sample.objects[index];
  if (!point || !sample.settled?.[index] || sample.held?.[index] || Math.abs(point[2] - height) > .016) return false;
  const x = Math.abs(point[0] - zone.center[0]), y = Math.abs(point[1] - zone.center[1]);
  const footprint = sample.footprints[index];
  if (zone.half) return x + footprint[0] <= zone.half[0] && y + footprint[1] <= zone.half[1];
  return Math.hypot(x, y) + (margin ? Math.max(...footprint) : 0) <= zone.radius;
}

const axisLabels = ['x', 'y', 'z'];
const livePosition = (sample, index) => index === null ? sample.basket?.center : sample.objects[index];
const isHeld = (sample, index) => index === null ? sample.basket?.held : sample.held?.[index];
const isSettled = (sample, index) => index === null ? sample.basket?.settled : sample.settled?.[index];

export function compileCondition(rule, config, initial) {
  let nodes = 0;
  const invalid = () => { throw new Error('完成判定条件不受支持或引用了未知物体／区域'); };
  const objectIndex = (id) => id === 'basket' ? null : config.objects.findIndex(({ name }) => name === id);
  const compile = (node, depth = 0) => {
    if (++nodes > 24 || depth > 4 || !node || typeof node !== 'object' || Array.isArray(node) || Object.keys(node).length !== 1) return invalid();
    const [[op, args]] = Object.entries(node);
    if (!Array.isArray(args)) return invalid();
    if (op === 'all' || op === 'any' || op === 'sequence') {
      if (args.length < 2 || args.length > 6) return invalid();
      const children = args.map((child) => compile(child, depth + 1));
      let next = 0;
      return {
        update(sample) {
          if (op !== 'sequence') {
            const matches = children.map((child) => child.update(sample));
            return op === 'all' ? matches.every(Boolean) : matches.some(Boolean);
          }
          if (next < children.length && children[next].update(sample)) next++;
          return next === children.length;
        },
        code: `${op}(\n${children.map(({ code }) => code.replace(/^/gm, '  ')).join(',\n')}\n)`,
      };
    }
    const [object, value] = args, index = objectIndex(object);
    if (index === -1 || args.length !== 2) return invalid();
    const code = `${op}(${args.map((arg) => JSON.stringify(arg)).join(', ')})`;
    if (op === 'placed' && index !== null && typeof value === 'string' && Object.hasOwn(config.zones, value)) {
      const basket = value === 'basket';
      return { code, update(sample) {
        const zone = config.zones[value], pose = basket ? sample.basket : undefined;
        if (basket && !pose?.upright) return false;
        return isPlaced(sample, index, pose ? { ...zone, center: pose.center } : zone, pose?.center[2] ?? config.surface, basket);
      } };
    }
    if (op === 'at') {
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some((key) => !['origin', 'offset', 'state'].includes(key))) return invalid();
      const { origin, offset, state } = value;
      if (!['settled', 'held', 'any'].includes(state) || !offset || typeof offset !== 'object' || Array.isArray(offset)) return invalid();
      const fields = Object.entries(offset);
      if (!fields.length || fields.some(([axis, bounds]) => !axisLabels.includes(axis) || !Array.isArray(bounds) || bounds.length !== 2 || !bounds.every(Number.isFinite) || bounds[0] >= bounds[1])) return invalid();
      const ranges = fields.map(([axis, [min, max]]) => [axisLabels.indexOf(axis), min, max]);
      let anchor;
      if (Array.isArray(origin) && origin.length === 3 && origin.every(Number.isFinite)) anchor = () => origin;
      else if (typeof origin === 'string' && origin.startsWith('$')) {
        const target = objectIndex(origin.slice(1));
        if (target === -1 || target === index) return invalid();
        anchor = (sample) => livePosition(sample, target);
      } else return invalid();
      return { code, update(sample) {
        const point = livePosition(sample, index), target = anchor(sample);
        if (!point || !target) return false;
        if (state === 'settled' && (!isSettled(sample, index) || isHeld(sample, index))) return false;
        if (state === 'held' && !isHeld(sample, index)) return false;
        return ranges.every(([axis, min, max]) => {
          const delta = point[axis] - target[axis];
          return delta >= min && delta <= max;
        });
      } };
    }
    if (!['lifted', 'moved'].includes(op) || !Number.isFinite(value) || value < .01 || value > .3 || !initial) return invalid();
    const start = livePosition(initial, index);
    if (!start) return invalid();
    const [x, y, z] = start;
    return { code, update(sample) {
      const point = livePosition(sample, index);
      if (!point) return false;
      if (op === 'lifted') return !!isHeld(sample, index) && point[2] - z >= value;
      return !!isSettled(sample, index) && !isHeld(sample, index) && Math.hypot(point[0] - x, point[1] - y) >= value;
    } };
  };
  return compile(rule);
}
