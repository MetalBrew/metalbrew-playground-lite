import { ConeGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, Vector3 } from 'three';

export function createPoseAxes() {
  const axes = new Group();
  const shaft = new CylinderGeometry(0.014, 0.014, 1.18, 12);
  const tip = new ConeGeometry(0.065, 0.2, 16);
  const up = new Vector3(0, 1, 0);
  for (const [direction, color] of [
    [new Vector3(1, 0, 0), '#ff827b'],
    [new Vector3(0, 1, 0), '#76d7a8'],
    [new Vector3(0, 0, 1), '#81b9ff'],
  ]) {
    const material = new MeshStandardMaterial({ color, roughness: 0.55 });
    for (const sign of [1, -1]) {
      const arrow = new Group(),
        line = new Mesh(shaft, material);
      line.position.y = 0.59;
      arrow.add(line);
      if (sign > 0) {
        const head = new Mesh(tip, material);
        head.position.y = 1.28;
        arrow.add(head);
      }
      arrow.quaternion.setFromUnitVectors(up, direction.clone().multiplyScalar(sign));
      if (sign < 0) arrow.scale.setScalar(0.9);
      axes.add(arrow);
    }
  }
  return axes;
}
