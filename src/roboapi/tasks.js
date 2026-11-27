import { footprintGap, inRange, matchRanges, matchRegion, objectGeometry, sceneRegions, worldRotation } from './geometry.js';

export const conditionLimits = { depth: 4, nodes: 24, group: 6 };
export const restingSpeeds = { linearSpeed: [null, .012], angularSpeed: [null, .5] };

const at = (id, constraints) => ({ at: [id, constraints] });
const atRest = (condition) => ({ hold: [.2, condition] });
const releasedOnTable = { support: 'table', gripperContact: false, ...restingSpeeds };

export const presets = [
  { id: 'orange-robot-side', text: '把橙色机器人翻到侧面，让它侧躺在桌上。', english: 'Tip the orange robot toy over so it is lying on its side on the table. Release it there.',
    condition: atRest(at('orange_robot', { angle: { axis: '+Z', toward: 'world:+Z', degrees: [60, 120] }, ...releasedOnTable })) },
  { id: 'pink-toy-cross', text: '把粉色玩具放到蓝色十字上。', english: 'Pick up the pink rubber toy and place it on the blue cross labeled Position 3. Release it there.',
    condition: atRest(at('pink_toy', { region: 'position3', match: 'center', ...releasedOnTable })) },
  { id: 'red-cube-beside-green', text: '把红色方块摆到绿色方块旁边。', english: 'Pick up the red cube and set it down next to the green cube. Release it on the table.',
    condition: atRest({ all: [
      at('green_cube', { support: 'table' }),
      at('red_cube', { distance: { to: '$green_cube', axes: 'xy', measure: 'bounds', meters: [0, .06] }, ...releasedOnTable }),
    ] }) },
];

const axes = ['x', 'y', 'z'];
const groups = new Set(['all', 'any', 'sequence']);
const matchModes = ['origin', 'center', 'intersects', 'inside'];
const fields = ['origin', 'offset', 'frame', 'match', 'region', 'margin', 'distance', 'angle', 'support', 'gripperContact', ...Object.keys(restingSpeeds)];
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isVector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const onlyFields = (value, names) => isRecord(value) && Object.keys(value).every((key) => names.includes(key));
const fixedFrame = (position) => ({ position, rotation: worldRotation });
const world = fixedFrame([0, 0, 0]);
const describe = (op, args) => `${op}(${args.map((arg) => JSON.stringify(arg)).join(', ')})`;
const indent = (code) => code.replace(/^/gm, '  ');

function axisVector(value) {
  if (typeof value === 'string' && /^[+-][XYZ]$/.test(value)) {
    return axes.map((axis) => axis === value[1].toLowerCase() ? (value[0] === '-' ? -1 : 1) : 0);
  }
  if (isVector(value)) {
    const length = Math.hypot(...value);
    if (length > 0 && Number.isFinite(length)) return value.map((coord) => coord / length);
  }
  return null;
}

function worldAxis(rotation, axis) {
  return [0, 3, 6].map((row) => axis.reduce((sum, value, i) => sum + value * rotation[row + i], 0));
}

export function compileCondition(rule, scene, initial) {
  const ids = new Set(Object.keys(initial.entities));
  const regions = new Map(sceneRegions(scene, initial).map((region) => [region.id, region]));
  const invalid = (path, reason) => { throw new Error(`完成判定 ${path}：${reason}`); };
  let nodes = 0;

  function frameFor(reference, path) {
    if (isVector(reference)) {
      const frame = fixedFrame(reference);
      return () => frame;
    }
    if (reference === 'world') return () => world;
    if (typeof reference === 'string') {
      if (reference.startsWith('$') && ids.has(reference.slice(1))) return (sample) => sample.entities[reference.slice(1)];
      const region = regions.get(reference);
      if (region) return frameFor(region.frame ?? region.position, path);
    }
    if (onlyFields(reference, ['initial']) && ids.has(reference.initial)) return () => initial.entities[reference.initial];
    return invalid(path, '需要世界坐标、实时物体、初始物体或已知区域');
  }

  function rangeFor(range, path, lower = -Infinity, upper = Infinity) {
    if (!Array.isArray(range) || range.length !== 2 || range.every((bound) => bound === null) ||
        !range.every((bound) => bound === null || Number.isFinite(bound) && bound >= lower && bound <= upper) ||
        range[0] !== null && range[1] !== null && range[0] > range[1]) {
      return invalid(path, '需要从小到大的数值区间，可用 null 开放一端');
    }
    return range;
  }

  function offsetCheck(value, mode, path) {
    const anchor = frameFor(value.origin, `${path}.origin`);
    const local = value.frame === 'local';
    if (value.frame !== undefined && !['world', 'local'].includes(value.frame)) invalid(`${path}.frame`, '需要 world 或 local');
    if (!onlyFields(value.offset, axes) || !Object.keys(value.offset).length) invalid(`${path}.offset`, '需要至少一个 XYZ 区间');
    const ranges = Object.entries(value.offset).map(([axis, range]) => [axes.indexOf(axis), rangeFor(range, `${path}.offset.${axis}`)]);
    return (entity, sample) => {
      const reference = anchor(sample);
      if (!reference) return false;
      const frame = local ? reference : fixedFrame(reference.position);
      return matchRanges(objectGeometry(entity, mode, frame), ranges, mode);
    };
  }

  function regionCheck(id, mode, margin, path) {
    const region = regions.get(id);
    if (!region) invalid(`${path}.region`, '未知区域');
    if (!Number.isFinite(margin) || margin < 0) invalid(`${path}.margin`, '需要非负米数');
    const anchor = frameFor(id, path);
    return (entity, sample) => {
      const frame = anchor(sample);
      return !!frame && matchRegion(objectGeometry(entity, mode, frame), region, mode, margin);
    };
  }

  function distanceCheck(value, path) {
    if (!onlyFields(value, ['to', 'axes', 'measure', 'meters'])) invalid(path, '需要 to、axes、measure 和 meters');
    const { to, axes: dimensions = 'xyz', measure = 'center', meters } = value;
    if (!['xy', 'xyz'].includes(dimensions) || !['origin', 'center', 'bounds'].includes(measure) ||
        measure === 'bounds' && (dimensions !== 'xy' || typeof to !== 'string' || !to.startsWith('$') || !ids.has(to.slice(1)))) {
      invalid(path, '需要有效的距离测量方式，bounds 仅用于两个实时物体的 XY 足迹');
    }
    const targetFor = frameFor(to, `${path}.to`);
    const range = rangeFor(meters, `${path}.meters`, 0);
    return (entity, sample) => {
      const target = targetFor(sample);
      if (!target) return false;
      if (measure === 'bounds') return inRange(footprintGap(entity.bounds, target.bounds), range);
      const from = measure === 'origin' ? entity.position : entity.bounds.center;
      const end = measure === 'center' && target.bounds ? target.bounds.center : target.position;
      const dx = from[0] - end[0], dy = from[1] - end[1];
      return inRange(dimensions === 'xy' ? Math.hypot(dx, dy) : Math.hypot(dx, dy, from[2] - end[2]), range);
    };
  }

  function angleCheck(value, path) {
    if (!onlyFields(value, ['axis', 'toward', 'degrees'])) invalid(path, '需要 axis、toward 和 degrees');
    const { axis, toward, degrees } = value;
    const direction = axisVector(axis);
    if (!direction) invalid(`${path}.axis`, '需要带符号的轴或非零三维向量');
    let targetAxis, reference;
    if (typeof toward === 'string') {
      const parts = toward.split(':');
      if (parts.length === 2) {
        reference = parts[0];
        targetAxis = axisVector(parts[1]);
      }
    } else if (isVector(toward)) {
      reference = 'world';
      targetAxis = axisVector(toward);
    } else if (onlyFields(toward, ['frame', 'axis'])) {
      reference = toward.frame;
      targetAxis = axisVector(toward.axis);
    }
    if (!targetAxis || !reference) invalid(`${path}.toward`, '需要包含参考坐标系的轴或世界向量');
    const targetFor = frameFor(reference, `${path}.toward`);
    const range = rangeFor(degrees, `${path}.degrees`, 0, 180);
    return (entity, sample) => {
      const target = targetFor(sample);
      if (!target) return false;
      const a = worldAxis(entity.rotation, direction), b = worldAxis(target.rotation, targetAxis);
      const dot = a.reduce((sum, coord, i) => sum + coord * b[i], 0);
      const cross = Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
      return inRange(Math.atan2(cross, dot) * 180 / Math.PI, range);
    };
  }

  function leaf(args, path) {
    const [id, value] = args;
    if (args.length !== 2 || !ids.has(id) || !onlyFields(value, fields)) invalid(path, '需要已知物体 ID 和支持的约束字段');
    const { origin, offset, region, frame, match = 'origin', margin, distance, angle, support, gripperContact } = value;
    if (!matchModes.includes(match) || (origin === undefined) !== (offset === undefined) ||
        frame !== undefined && offset === undefined || margin !== undefined && region === undefined ||
        value.match !== undefined && offset === undefined && region === undefined) invalid(path, '位置、参考系或区域参数组合无效');
    const checks = [];
    if (support !== undefined) {
      if (support === id || support !== 'table' && !ids.has(support)) invalid(`${path}.support`, '未知支撑面');
      checks.push((entity) => entity.support.includes(support));
    }
    if (gripperContact !== undefined) {
      if (typeof gripperContact !== 'boolean') invalid(`${path}.gripperContact`, '需要布尔值');
      checks.push((entity) => entity.gripperContact === gripperContact);
    }
    for (const speed of Object.keys(restingSpeeds)) {
      if (value[speed] === undefined) continue;
      const range = rangeFor(value[speed], `${path}.${speed}`, 0);
      checks.push((entity) => inRange(entity[speed], range));
    }
    if (angle !== undefined) checks.push(angleCheck(angle, `${path}.angle`));
    if (offset !== undefined) checks.push(offsetCheck(value, match, path));
    if (region !== undefined) checks.push(regionCheck(region, match, margin === undefined ? 0 : margin, path));
    if (distance !== undefined) checks.push(distanceCheck(distance, `${path}.distance`));
    if (!checks.length) invalid(path, '至少需要一个约束');
    const matches = (sample) => {
      const entity = sample.entities[id];
      return !!entity && checks.every((check) => check(entity, sample));
    };
    return { code: describe('at', args), matches, update: matches };
  }

  function compile(node, path = '条件', depth = 0) {
    if (++nodes > conditionLimits.nodes || depth > conditionLimits.depth || !isRecord(node) || Object.keys(node).length !== 1) {
      return invalid(path, '节点格式或复杂度无效');
    }
    const [[op, args]] = Object.entries(node);
    const location = `${path}.${op}`;
    if (!Array.isArray(args)) return invalid(location, '参数必须是数组');
    if (op === 'at') return leaf(args, location);
    if (op === 'hold') {
      const [seconds, childRule] = args;
      if (args.length !== 2 || !Number.isFinite(seconds) || seconds <= 0) return invalid(location, '需要正数秒数和一个子条件');
      const child = compile(childRule, `${location}[1]`, depth + 1);
      let since;
      return { code: `hold(${seconds},\n${indent(child.code)}\n)`, matches: child.matches,
        update(sample, time) {
          if (!child.update(sample, time)) { since = undefined; return false; }
          since ??= time;
          return time - since >= seconds;
        },
      };
    }
    if (!groups.has(op) || args.length < 2 || args.length > conditionLimits.group) return invalid(location, '组合方式或子条件数量无效');
    const children = args.map((child, index) => compile(child, `${location}[${index}]`, depth + 1));
    const code = `${op}(\n${children.map((child) => indent(child.code)).join(',\n')}\n)`;
    if (op === 'sequence') {
      let next = 0;
      return { code, matches: () => false, update(sample, time) {
        if (next < children.length && children[next].update(sample, time)) next++;
        return next === children.length;
      } };
    }
    const combine = (results) => op === 'all' ? results.every(Boolean) : results.some(Boolean);
    return { code, matches: (sample) => combine(children.map((child) => child.matches(sample))),
      update: (sample, time) => combine(children.map((child) => child.update(sample, time))) };
  }

  const { code, matches, update } = compile(rule);
  return { rule, code, initiallyMatches: matches(initial), update };
}
