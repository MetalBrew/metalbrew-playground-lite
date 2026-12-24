import { BufferAttribute, BufferGeometry, DynamicDrawUsage, LineBasicMaterial, LineSegments } from 'three';
import { fanCount } from './code128.js';

export function scannerLaser(root) {
  const laser = new LineSegments(
    new BufferGeometry(),
    new LineBasicMaterial({ color: '#ff272d', toneMapped: false, depthWrite: false }),
  );
  const laserCoords = new Float32Array((fanCount - 1) * 6);
  const laserBuffer = new BufferAttribute(laserCoords, 3).setUsage(DynamicDrawUsage);
  laser.geometry.setAttribute('position', laserBuffer);
  laser.frustumCulled = false;
  root.add(laser);
  return (coordinates) => {
    laserCoords.set(coordinates);
    laserBuffer.needsUpdate = true;
    laser.geometry.setDrawRange(0, coordinates.length / 3);
    laser.visible = coordinates.length > 0;
  };
}
