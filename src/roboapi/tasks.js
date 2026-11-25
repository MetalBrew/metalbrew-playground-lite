import { intersectsRanges } from './geometry.js';

export const positionTolerance = { x: .025, y: .025, z: .015 };
export const poseToleranceDegrees = 30;
export const conditionLimits = { depth: 4, nodes: 24, group: 6 };

export const presets = [
  { id: 'orange-robot-side', text: '把橙色机器人翻到侧面，让它侧躺在桌上。', english: 'Tip the orange robot toy over so it is lying on its side on the table. Release it there.',
    condition: () => ({ at: ['orange_robot', { pose: 'on_side', support: 'table', state: 'settled' }] }) },
  { id: 'pink-toy-cross', text: '把粉色玩具放到蓝色十字上。', english: 'Pick up the pink rubber toy and place it on the blue cross labeled Position 3. Release it there.',
    condition(scene) {
      const { center, markerRadius } = scene.zones.position3;
      const span = [-markerRadius, markerRadius];
      return { at: ['pink_toy', { origin: [...center, scene.surface], offset: { x: span, y: span }, support: 'table', state: 'settled' }] };
    } },
  { id: 'red-cube-beside-green', text: '把红色方块摆到绿色方块旁边。', english: 'Pick up the red cube and set it down next to the green cube. Release it on the table.',
    condition(scene) {
      const { span } = scene.objects.find(({ name }) => name === 'green_cube');
      const [width, depth] = span;
      const x = width / 2, y = depth / 2;
      const reach = .06;
      return { all: [
        { at: ['green_cube', { support: 'table', state: 'settled' }] },
        { at: ['red_cube', { support: 'table', state: 'settled' }] },
        { any: [
          { x: [x, x + reach], y: [-y - reach, y + reach] },
          { x: [-x - reach, -x], y: [-y - reach, y + reach] },
          { x: [-x - reach, x + reach], y: [y, y + reach] },
          { x: [-x - reach, x + reach], y: [-y - reach, -y] },
        ].map((offset) => ({ at: ['red_cube', { origin: '$green_cube', offset }] })) },
      ] };
    } },
];

const axisLabels = Object.keys(positionTolerance);
const poseTolerance = poseToleranceDegrees * Math.PI / 180;
const verticalAlignment = Math.cos(poseTolerance), horizontalAlignment = Math.sin(poseTolerance);
const poses = {
  upright: (up) => up >= verticalAlignment,
  on_side: (up) => Math.abs(up) <= horizontalAlignment,
  upside_down: (up) => up <= -verticalAlignment,
};
const fields = new Set(['origin', 'offset', 'pose', 'support', 'state']);
const groups = new Set(['all', 'any', 'sequence']);
const describe = (op, args) => `${op}(${args.map((arg) => JSON.stringify(arg)).join(', ')})`;
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function compileCondition(rule, initial) {
  const ids = new Set(Object.keys(initial.entities));
  const supports = new Set(['table', ...ids]);
  const invalid = () => { throw new Error('完成判定条件不受支持或引用了未知物体／支撑面'); };
  let nodes = 0;

  function anchorFor(origin, subject) {
    if (Array.isArray(origin) && origin.length === 3 && origin.every(Number.isFinite)) return () => origin;
    if (typeof origin === 'string' && origin.startsWith('$')) {
      const id = origin.slice(1);
      if (ids.has(id) && id !== subject) return (sample) => sample.entities[id]?.position;
    }
    if (isRecord(origin) && Object.keys(origin).length === 1 && ids.has(origin.initial)) {
      const { position } = initial.entities[origin.initial];
      return () => position;
    }
    return invalid();
  }

  function spatialRanges(offset) {
    if (!isRecord(offset) || !Object.keys(offset).length) return invalid();
    return Object.entries(offset).map(([axis, range]) => {
      if (!axisLabels.includes(axis) || !Array.isArray(range) || range.length !== 2) return invalid();
      const [min, max] = range;
      if (min === null && max === null || !range.every((bound) => bound === null || Number.isFinite(bound)) ||
          min !== null && max !== null && min > max) return invalid();
      const width = 2 * positionTolerance[axis];
      if (min === null || max === null || max - min >= width) return [axis, range];
      let lower = min + (max - min - width) / 2;
      if (min >= 0 && max > 0) lower = Math.max(0, lower);
      if (max <= 0 && min < 0) lower = Math.min(-width, lower);
      return [axis, [lower, lower + width].map((bound) => Number(bound.toFixed(6)))];
    });
  }

  function compile(node, depth = 0) {
    if (++nodes > conditionLimits.nodes || depth > conditionLimits.depth || !isRecord(node) || Object.keys(node).length !== 1) return invalid();
    const [[op, args]] = Object.entries(node);
    if (!Array.isArray(args)) return invalid();
    if (groups.has(op)) {
      if (args.length < 2 || args.length > conditionLimits.group) return invalid();
      const children = args.map((child) => compile(child, depth + 1));
      let next = 0;
      return {
        update(sample) {
          if (op === 'sequence') {
            if (next < children.length && children[next].update(sample)) next++;
            return next === children.length;
          }
          const matches = children.map((child) => child.update(sample));
          return op === 'all' ? matches.every(Boolean) : matches.some(Boolean);
        },
        code: `${op}(\n${children.map(({ code }) => code.replace(/^/gm, '  ')).join(',\n')}\n)`,
      };
    }
    const [id, value] = args;
    if (op !== 'at' || args.length !== 2 || !ids.has(id) || !isRecord(value) || Object.keys(value).some((key) => !fields.has(key))) return invalid();
    const { origin, offset, pose, support, state = 'any' } = value;
    if (!['settled', 'held', 'any'].includes(state) || support !== undefined && (!supports.has(support) || support === id) ||
        pose !== undefined && (typeof pose !== 'string' || !Object.hasOwn(poses, pose)) ||
        (origin === undefined) !== (offset === undefined)) return invalid();
    if (!offset && !pose && !support && state === 'any') return invalid();
    const anchor = origin === undefined ? null : anchorFor(origin, id);
    const normalizedOffset = anchor && spatialRanges(offset);
    const ranges = normalizedOffset && normalizedOffset.map(([axis, [min, max]]) => [axisLabels.indexOf(axis), min, max]);
    const code = describe(op, [id, ranges ? { ...value, offset: Object.fromEntries(normalizedOffset) } : value]);
    return { code, update(sample) {
      const object = sample.entities[id];
      if (!object) return false;
      if (state === 'settled' && (!object.settled || object.held) || state === 'held' && !object.held) return false;
      if (support !== undefined && !object.support.includes(support)) return false;
      if (pose !== undefined && !poses[pose](object.rotation[8])) return false;
      if (!ranges) return true;
      const point = anchor(sample);
      return !!point && intersectsRanges(object.bounds, point, ranges);
    } };
  }

  return compile(rule);
}
