import { Box3 } from 'three';
import { OBB } from 'three/addons/math/OBB.js';

const region = new Box3(), object = new OBB();

export function projectedHalfSize({ half, rotation }, axis) {
  return half.reduce((size, length, i) => size + length * Math.abs(rotation[axis * 3 + i]), 0);
}

export function intersectsRanges(bounds, origin, ranges) {
  object.center.fromArray(bounds.center);
  object.halfSize.fromArray(bounds.half);
  object.rotation.set(...bounds.rotation);
  for (let axis = 0; axis < 3; axis++) {
    const extent = projectedHalfSize(bounds, axis);
    region.min.setComponent(axis, bounds.center[axis] - extent);
    region.max.setComponent(axis, bounds.center[axis] + extent);
  }
  for (const [axis, min, max] of ranges) {
    if (min !== null) region.min.setComponent(axis, Math.max(region.min.getComponent(axis), origin[axis] + min));
    if (max !== null) region.max.setComponent(axis, Math.min(region.max.getComponent(axis), origin[axis] + max));
  }
  return !region.isEmpty() && object.intersectsBox3(region);
}
