export const presets = [
  { id: 'orange-area1', name: '把橙色机器人放进绿色的 Area 1。', instruction: 'Pick up the orange robot and place it inside green Area 1. Release it there.', targets: [['orange_robot', 'area1']] },
  { id: 'dino-basket', name: '把三角龙放进蓝绿色篮筐。', instruction: 'Pick up the triceratops and place it inside the teal basket. Release it there.', targets: [['triceratops', 'basket']] },
  { id: 'pink-position3', name: '把粉色玩具放在 Position 3。', instruction: 'Pick up the pink rubber toy and place it on the blue cross labeled Position 3. Release it there.', targets: [['pink_toy', 'position3']] },
  { id: 'crayons-area2', name: '把蜡笔盒放进红色的 Area 2。', instruction: 'Pick up the crayon box and place it inside red Area 2. Release it there.', targets: [['crayons', 'area2']] },
  { id: 'two-objects', name: '先摆放橙色机器人，再把三角龙放进篮筐。', instruction: 'First place and release the orange robot inside green Area 1. Then place and release the triceratops inside the teal basket.', targets: [['orange_robot', 'area1'], ['triceratops', 'basket']] },
];

function isPlaced(sample, index, zone, height, margin) {
  const point = sample.objects[index];
  if (!point || !sample.settled?.[index] || sample.held?.[index] || Math.abs(point[2] - height) > .016) return false;
  const x = Math.abs(point[0] - zone.center[0]), y = Math.abs(point[1] - zone.center[1]);
  const footprint = sample.footprints[index];
  if (zone.half) return x + footprint[0] <= zone.half[0] && y + footprint[1] <= zone.half[1];
  return Math.hypot(x, y) + (margin ? Math.max(...footprint) : 0) <= zone.radius;
}

export function compileCondition(rule, config, initial) {
  let nodes = 0;
  const invalid = () => { throw new Error('完成判定条件不受支持或引用了未知物体／区域'); };
  const compile = (node, depth = 0) => {
    if (++nodes > 24 || depth > 4 || !node || typeof node !== 'object' || Array.isArray(node) || Object.keys(node).length !== 1) return invalid();
    const [[op, args]] = Object.entries(node);
    if (!Array.isArray(args)) return invalid();
    if (op === 'all' || op === 'sequence') {
      if (args.length < 2 || args.length > 6) return invalid();
      const children = args.map((child) => compile(child, depth + 1));
      let next = 0;
      return {
        update(sample) {
          if (op === 'all') return children.map((child) => child.update(sample)).every(Boolean);
          if (next < children.length && children[next].update(sample)) next++;
          return next === children.length;
        },
        code: `${op}(\n${children.map(({ code }) => code.replace(/^/gm, '  ')).join(',\n')}\n)`,
      };
    }
    const [object, value] = args, index = config.objects.findIndex(({ name }) => name === object);
    if (index < 0 || args.length !== 2) return invalid();
    const code = `${op}(${args.map((arg) => JSON.stringify(arg)).join(', ')})`;
    if (op === 'placed' && typeof value === 'string' && Object.hasOwn(config.zones, value)) {
      const basket = value === 'basket';
      return { code, update(sample) {
        const zone = config.zones[value], pose = basket && sample.basket;
        if (pose && !pose.upright) return false;
        return isPlaced(sample, index, pose ? { ...zone, center: pose.center } : zone, pose ? pose.center[2] : config.surface + (basket ? .006 : 0), basket);
      } };
    }
    if (!['lifted', 'moved'].includes(op) || !Number.isFinite(value) || value < .01 || value > .3 || !initial?.objects[index]) return invalid();
    const [x, y, z] = initial.objects[index];
    return { code, update(sample) {
      const point = sample.objects[index];
      if (!point) return false;
      if (op === 'lifted') return !!sample.held?.[index] && point[2] - z >= value;
      return !!sample.settled?.[index] && !sample.held?.[index] && Math.hypot(point[0] - x, point[1] - y) >= value;
    } };
  };
  return compile(rule);
}

export function createJudge(preset, config) {
  const conditions = preset.targets.map((target) => compileCondition({ placed: target }, config));
  let stage = 0;
  return {
    update(sample) {
      if (stage < conditions.length && conditions[stage].update(sample)) stage++;
      return stage === conditions.length && conditions.every((condition) => condition.update(sample));
    },
  };
}
