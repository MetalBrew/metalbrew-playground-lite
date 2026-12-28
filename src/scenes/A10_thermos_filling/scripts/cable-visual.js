import {
  BufferAttribute,
  BufferGeometry,
  CubicBezierCurve3,
  DynamicDrawUsage,
  Mesh,
  Quaternion,
  Vector3,
} from 'three';

const sides = 16;
const divisions = 4;
const circle = Array.from({ length: sides }, (_, i) => {
  const angle = (2 * Math.PI * i) / sides;
  return [Math.cos(angle), Math.sin(angle)];
});

export function cableVisual(root, name) {
  const prefix = `${name}_`;
  const links = [];
  let terminal;
  root.traverse((object) => {
    if (!object.isMesh || object.material.name !== `${name}_jacket`) return;
    const body = object.parent.userData.name;
    if (body?.startsWith(prefix)) links[Number(body.slice(prefix.length))] = object;
    else terminal = object;
  });
  if (links.length < 2 || !terminal) return null;

  const { geometry: capsule, material } = links[0];
  capsule.computeBoundingBox();
  const radius = capsule.boundingBox.max.x;
  terminal.geometry.computeBoundingBox();
  const halfLength = terminal.geometry.boundingBox.max.z - radius;
  const ends = [-halfLength, halfLength].map((z) => new Vector3(0, 0, z).applyMatrix4(terminal.matrix));
  const lastLink = links.at(-1).parent.getWorldPosition(new Vector3());
  const world = new Vector3();
  if (
    terminal.parent.localToWorld(world.copy(ends[0])).distanceToSquared(lastLink) >
    terminal.parent.localToWorld(world.copy(ends[1])).distanceToSquared(lastLink)
  )
    ends.reverse();

  const bodies = links.map((link) => link.parent.userData.mujoco_body);
  const terminalBody = terminal.parent.userData.mujoco_body;
  for (const link of links) link.removeFromParent();
  terminal.removeFromParent();

  const count = bodies.length + ends.length;
  const points = Array.from({ length: count }, () => new Vector3());
  const directions = Array.from({ length: count - 1 }, () => new Vector3());
  const lengths = new Float32Array(count - 1);
  const tangents = points.map(() => new Vector3());
  const rings = 1 + (count - 1) * divisions;
  const positions = new BufferAttribute(new Float32Array(rings * sides * 3), 3).setUsage(DynamicDrawUsage);
  const normals = new BufferAttribute(new Float32Array(positions.array.length), 3).setUsage(DynamicDrawUsage);
  const indices = [];
  for (let ring = 0; ring < rings - 1; ring++) {
    for (let side = 0; side < sides; side++) {
      const a = ring * sides + side,
        b = ring * sides + ((side + 1) % sides);
      indices.push(a, b, b + sides, a, b + sides, a + sides);
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', positions);
  geometry.setAttribute('normal', normals);
  geometry.setIndex(indices);
  const mesh = new Mesh(geometry, material);
  mesh.name = prefix + 'surface';
  mesh.frustumCulled = false;
  root.add(mesh);

  const curve = new CubicBezierCurve3();
  const rotation = new Quaternion();
  const center = new Vector3(),
    tangent = new Vector3(),
    previous = new Vector3();
  const across = new Vector3(),
    binormal = new Vector3(),
    normal = new Vector3();
  const x = new Vector3(1, 0, 0),
    y = new Vector3(0, 1, 0);

  return (poses, visualBodies) => {
    const offset = (id) => (visualBodies?.[id] ?? id) * 7;
    const k = offset(terminalBody);
    if (k < 0 || k + 6 >= poses.length) return;
    for (let i = 0; i < bodies.length; i++) {
      const start = offset(bodies[i]);
      if (start < 0 || start + 2 >= poses.length) return;
      points[i].fromArray(poses, start);
    }
    rotation.set(poses[k + 4], poses[k + 5], poses[k + 6], poses[k + 3]);
    world.fromArray(poses, k);
    for (let end = 0; end < ends.length; end++) {
      points[bodies.length + end].copy(ends[end]).applyQuaternion(rotation).add(world);
    }

    for (let i = 0; i < directions.length; i++) {
      const delta = directions[i].subVectors(points[i + 1], points[i]);
      lengths[i] = delta.length();
      delta.normalize();
    }
    tangents[0].copy(directions[0]);
    tangents[1].copy(directions[0]);
    for (let i = 2; i < count - 2; i++) tangents[i].addVectors(directions[i - 1], directions[i]).normalize();
    tangents[count - 2].copy(directions.at(-1));
    tangents[count - 1].copy(directions.at(-1));

    across.crossVectors(tangents[0], Math.abs(tangents[0].x) < 0.8 ? x : y).normalize();
    previous.copy(tangents[0]);
    let vertex = 0;
    for (let i = 0; i < directions.length; i++) {
      const length = lengths[i] / 3;
      curve.v0.copy(points[i]);
      curve.v1.copy(points[i]).addScaledVector(tangents[i], length);
      curve.v2.copy(points[i + 1]).addScaledVector(tangents[i + 1], -length);
      curve.v3.copy(points[i + 1]);
      for (let j = i ? 1 : 0; j <= divisions; j++) {
        const t = j / divisions,
          u = 1 - t;
        curve.getPoint(t, center);
        tangent
          .copy(tangents[i])
          .multiplyScalar(u * u * length)
          .addScaledVector(curve.v2, 2 * u * t)
          .addScaledVector(curve.v1, -2 * u * t)
          .addScaledVector(tangents[i + 1], t * t * length);
        if (tangent.lengthSq() > 1e-12) tangent.normalize();
        else tangent.copy(previous);
        across.applyQuaternion(rotation.setFromUnitVectors(previous, tangent));
        binormal.crossVectors(tangent, across);
        previous.copy(tangent);
        for (const [cos, sin] of circle) {
          normal.copy(across).multiplyScalar(cos).addScaledVector(binormal, sin);
          normal.toArray(normals.array, vertex);
          normal.multiplyScalar(radius).add(center).toArray(positions.array, vertex);
          vertex += 3;
        }
      }
    }
    positions.needsUpdate = normals.needsUpdate = true;
  };
}
