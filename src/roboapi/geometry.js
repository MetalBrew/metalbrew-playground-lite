import { Box3 } from 'three';
import { OBB } from 'three/addons/math/OBB.js';

const box = new Box3(), object = new OBB();
export const worldRotation = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function projectedHalfSize({ half, rotation }, axis) {
  return half.reduce((size, length, i) => size + length * Math.abs(rotation[axis * 3 + i]), 0);
}

export function localPoint(point, origin, rotation) {
  const [x, y, z] = point.map((value, axis) => value - origin[axis]);
  return [0, 1, 2].map((axis) => x * rotation[axis] + y * rotation[axis + 3] + z * rotation[axis + 6]);
}

export function localBox(bounds, origin, rotation) {
  if (rotation === worldRotation) return { ...bounds, center: localPoint(bounds.center, origin, rotation) };
  const r = bounds.rotation;
  const columns = [0, 1, 2].map((axis) => localPoint([r[axis], r[axis + 3], r[axis + 6]], [0, 0, 0], rotation));
  return { half: bounds.half, center: localPoint(bounds.center, origin, rotation),
    rotation: columns[0].flatMap((_, axis) => columns.map((column) => column[axis])) };
}

export function inRange(value, [min, max]) {
  return Number.isFinite(value) && (min === null || value >= min) && (max === null || value <= max);
}

export function matchRanges(bounds, ranges, mode) {
  if (mode === 'origin' || mode === 'center') return ranges.every(([axis, range]) => inRange(bounds[axis], range));
  if (mode === 'inside') return ranges.every(([axis, range]) => {
    const extent = projectedHalfSize(bounds, axis);
    return inRange(bounds.center[axis] - extent, range) && inRange(bounds.center[axis] + extent, range);
  });
  object.center.fromArray(bounds.center);
  object.halfSize.fromArray(bounds.half);
  object.rotation.set(...bounds.rotation);
  for (let axis = 0; axis < 3; axis++) {
    const extent = projectedHalfSize(bounds, axis);
    box.min.setComponent(axis, bounds.center[axis] - extent);
    box.max.setComponent(axis, bounds.center[axis] + extent);
  }
  for (const [axis, [min, max]] of ranges) {
    if (min !== null) box.min.setComponent(axis, Math.max(box.min.getComponent(axis), min));
    if (max !== null) box.max.setComponent(axis, Math.min(box.max.getComponent(axis), max));
  }
  return !box.isEmpty() && object.intersectsBox3(box);
}

export function objectGeometry(entity, mode, frame) {
  if (mode === 'origin' || mode === 'center') {
    return localPoint(mode === 'origin' ? entity.position : entity.bounds.center, frame.position, frame.rotation);
  }
  return localBox(entity.bounds, frame.position, frame.rotation);
}

function corners({ center, half, rotation }) {
  return Array.from({ length: 8 }, (_, index) => center.map((value, axis) =>
    half.reduce((sum, size, dim) => sum + (index & (1 << dim) ? size : -size) * rotation[axis * 3 + dim], value)));
}

function cross(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function hull(points) {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
    .filter((p, i, list) => i === 0 || p[0] !== list[i - 1][0] || p[1] !== list[i - 1][1]);
  if (sorted.length < 3) return sorted;
  function halfHull(vertices) {
    const result = [];
    for (const point of vertices) {
      while (result.length >= 2 && cross(result.at(-2), result.at(-1), point) <= 0) result.pop();
      result.push(point);
    }
    return result.slice(0, -1);
  }
  return halfHull(sorted).concat(halfHull([...sorted].reverse()));
}

function edges(points) {
  return points.map((point, index) => [point, points[(index + 1) % points.length]]);
}

function pointSegmentDistance([x, y], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / lengthSquared));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

function pointHullDistance(point, segments) {
  if (segments.length >= 3 && segments.every(([a, b]) => cross(a, b, point) >= 0)) return 0;
  return Math.min(...segments.map(([a, b]) => pointSegmentDistance(point, a, b)));
}

function segmentsCross(a, b, c, d) {
  const abC = cross(a, b, c), abD = cross(a, b, d), cdA = cross(c, d, a), cdB = cross(c, d, b);
  return abC * abD < 0 && cdA * cdB < 0;
}

export function footprintGap(first, second) {
  const a = hull(corners(first)), b = hull(corners(second));
  const aEdges = edges(a), bEdges = edges(b);
  if (aEdges.some(([p, q]) => bEdges.some(([r, s]) => segmentsCross(p, q, r, s)))) return 0;
  return Math.min(...a.map((point) => pointHullDistance(point, bEdges)), ...b.map((point) => pointHullDistance(point, aEdges)));
}

function clipZ(vertices, z) {
  if (!z) return vertices;
  const clipped = vertices.filter((point) => inRange(point[2], z));
  for (let index = 0; index < vertices.length; index++) {
    const a = vertices[index];
    for (const bit of [1, 2, 4]) {
      if (index & bit) continue;
      const b = vertices[index | bit];
      for (const plane of z) {
        if (plane === null || (a[2] - plane) * (b[2] - plane) >= 0) continue;
        const t = (plane - a[2]) / (b[2] - a[2]);
        clipped.push(a.map((value, axis) => value + t * (b[axis] - value)));
      }
    }
  }
  return clipped;
}

export function matchRegion(geometry, { shape, half, radius, z }, mode, margin) {
  const height = z?.map((value, i) => value + (i === 0 ? -margin : margin));
  if (shape === 'rectangle') {
    const ranges = half.map((size, axis) => [axis, [-size - margin, size + margin]]);
    return matchRanges(geometry, ranges, mode);
  }
  const limit = radius + margin;
  const radial = (point) => Math.hypot(point[0], point[1]) <= limit;
  if (mode === 'origin' || mode === 'center') return radial(geometry) && (!height || inRange(geometry[2], height));
  const vertices = corners(geometry);
  if (mode === 'inside') return vertices.every((point) => radial(point) && (!height || inRange(point[2], height)));
  const slice = clipZ(vertices, height);
  return slice.length > 0 && pointHullDistance([0, 0], edges(hull(slice))) <= limit;
}

export function sceneRegions(scene, initial) {
  const { basket, ...markers } = scene.zones;
  const regions = [{
    id: 'table', label: 'Tabletop footprint', shape: 'rectangle',
    position: [...scene.table.centerXY, scene.surface], half: scene.table.sizeXY.map((size) => size / 2),
  }];
  for (const [id, { label, center, half, radius, markerRadius }] of Object.entries(markers)) {
    const position = [...center, scene.surface];
    regions.push(half ? { id, label, position, shape: 'rectangle', half } :
      { id, label, position, shape: 'circle', radius: markerRadius ?? radius });
  }
  const entity = initial.entities.basket;
  if (entity) {
    const rim = localPoint(entity.bounds.center, entity.position, entity.rotation)[2] + entity.bounds.half[2];
    regions.push({ id: 'basket_interior', label: 'Teal basket interior', shape: 'cylinder', frame: '$basket',
      radius: basket.radius, z: [0, rim] });
  }
  return regions;
}
