import { msg } from '../../locales/index.js';
import { footprintGap, inRange, matchRanges, matchRegion, objectGeometry, sceneRegions, worldRotation } from './geometry.js';

export const conditionLimits = { depth: 4, nodes: 24, group: 6 };
export const restingSpeeds = { linearSpeed: [null, .012], angularSpeed: [null, .5] };

const at = (id, constraints) => ({ at: [id, constraints] });
const atRest = (condition) => ({ hold: [.2, condition] });
const releasedOnTable = { support: 'table', gripperContact: false, ...restingSpeeds };

export const presets = [
  { id: 'orange-robot-side', text: msg.roboapi.orangeRobot, english: 'Tip the orange robot toy over so it is lying on its side on the table. Release it there.',
    condition: atRest(at('orange_robot', { angle: { axis: '+Z', toward: 'world:+Z', degrees: [60, 120] }, ...releasedOnTable })) },
  { id: 'pink-toy-cross', text: msg.roboapi.pinkToy, english: 'Pick up the pink rubber toy and place it on the blue cross labeled Position 3. Release it there.',
    condition: atRest(at('pink_toy', { region: 'position3', match: 'center', ...releasedOnTable })) },
  { id: 'red-cube-beside-green', text: msg.roboapi.redCube, english: 'Pick up the red cube and set it down next to the green cube. Release it on the table.',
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
  const invalid = (path, reason) => { throw new Error(msg.rules.error(path, reason)); };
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
    return invalid(path, msg.rules.position);
  }

  function rangeFor(range, path, lower = -Infinity, upper = Infinity) {
    if (!Array.isArray(range) || range.length !== 2 || range.every((bound) => bound === null) ||
        !range.every((bound) => bound === null || Number.isFinite(bound) && bound >= lower && bound <= upper) ||
        range[0] !== null && range[1] !== null && range[0] > range[1]) {
      return invalid(path, msg.rules.range);
    }
    return range;
  }

  function offsetCheck(value, mode, path) {
    const anchor = frameFor(value.origin, `${path}.origin`);
    const local = value.frame === 'local';
    if (value.frame !== undefined && !['world', 'local'].includes(value.frame)) invalid(`${path}.frame`, msg.rules.frame);
    if (!onlyFields(value.offset, axes) || !Object.keys(value.offset).length) invalid(`${path}.offset`, msg.rules.axes);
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
    if (!region) invalid(`${path}.region`, msg.rules.region);
    if (!Number.isFinite(margin) || margin < 0) invalid(`${path}.margin`, msg.rules.distance);
    const anchor = frameFor(id, path);
    return (entity, sample) => {
      const frame = anchor(sample);
      return !!frame && matchRegion(objectGeometry(entity, mode, frame), region, mode, margin);
    };
  }

  function distanceCheck(value, path) {
    if (!onlyFields(value, ['to', 'axes', 'measure', 'meters'])) invalid(path, msg.rules.distanceFields);
    const { to, axes: dimensions = 'xyz', measure = 'center', meters } = value;
    if (!['xy', 'xyz'].includes(dimensions) || !['origin', 'center', 'bounds'].includes(measure) ||
        measure === 'bounds' && (dimensions !== 'xy' || typeof to !== 'string' || !to.startsWith('$') || !ids.has(to.slice(1)))) {
      invalid(path, msg.rules.measure);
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
    if (!onlyFields(value, ['axis', 'toward', 'degrees'])) invalid(path, msg.rules.angle);
    const { axis, toward, degrees } = value;
    const direction = axisVector(axis);
    if (!direction) invalid(`${path}.axis`, msg.rules.axis);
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
    if (!targetAxis || !reference) invalid(`${path}.toward`, msg.rules.reference);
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
    if (args.length !== 2 || !ids.has(id) || !onlyFields(value, fields)) invalid(path, msg.rules.object);
    const { origin, offset, region, frame, match = 'origin', margin, distance, angle, support, gripperContact } = value;
    if (!matchModes.includes(match) || (origin === undefined) !== (offset === undefined) ||
        frame !== undefined && offset === undefined || margin !== undefined && region === undefined ||
        value.match !== undefined && offset === undefined && region === undefined) invalid(path, msg.rules.combination);
    const checks = [];
    if (support !== undefined) {
      if (support === id || support !== 'table' && !ids.has(support)) invalid(`${path}.support`, msg.rules.support);
      checks.push((entity) => entity.support.includes(support));
    }
    if (gripperContact !== undefined) {
      if (typeof gripperContact !== 'boolean') invalid(`${path}.gripperContact`, msg.rules.boolean);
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
    if (!checks.length) invalid(path, msg.rules.constraint);
    const matches = (sample) => {
      const entity = sample.entities[id];
      return !!entity && checks.every((check) => check(entity, sample));
    };
    return { code: describe('at', args), matches, update: matches };
  }

  function compile(node, path = msg.rules.condition, depth = 0) {
    if (++nodes > conditionLimits.nodes || depth > conditionLimits.depth || !isRecord(node) || Object.keys(node).length !== 1) {
      return invalid(path, msg.rules.complexity);
    }
    const [[op, args]] = Object.entries(node);
    const location = `${path}.${op}`;
    if (!Array.isArray(args)) return invalid(location, msg.rules.arguments);
    if (op === 'at') return leaf(args, location);
    if (op === 'hold') {
      const [seconds, childRule] = args;
      if (args.length !== 2 || !Number.isFinite(seconds) || seconds <= 0) return invalid(location, msg.rules.duration);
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
    if (!groups.has(op) || args.length < 2 || args.length > conditionLimits.group) return invalid(location, msg.rules.operator);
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
