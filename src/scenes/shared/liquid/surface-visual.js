import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Mesh,
  MeshPhysicalMaterial,
  Vector3,
} from 'three';

const sides = 56;

export function liquidSurface(profile, { clearance = 0, ...options } = {}) {
  const inner = profile.map(([radius, z], i) => [
    Math.max(0, radius - clearance),
    z + (i === 0 ? clearance : i === profile.length - 1 ? -clearance : 0),
  ]);
  const rings = [[0, inner[0][1]], ...inner, [0, inner.at(-1)[1]]].map(([radius, z]) =>
    Array.from({ length: sides }, (_, i) => {
      const angle = (2 * Math.PI * i) / sides;
      return new Vector3(Math.cos(angle) * radius, Math.sin(angle) * radius, z);
    }),
  );
  const capacity = rings.length * sides * 2;
  const positions = new Float32Array((capacity + 1) * 3);
  const normals = new Float32Array(positions.length);
  const indices = new Uint16Array(capacity * 3);
  const points = Array.from({ length: capacity }, () => new Vector3());
  const polygon = [];
  const geometry = new BufferGeometry();
  const vertices = new BufferAttribute(positions, 3).setUsage(DynamicDrawUsage);
  const normal = new BufferAttribute(normals, 3).setUsage(DynamicDrawUsage);
  const index = new BufferAttribute(indices, 1).setUsage(DynamicDrawUsage);
  geometry.setAttribute('position', vertices).setAttribute('normal', normal).setIndex(index);
  const material = new MeshPhysicalMaterial({ ior: 1.33, roughness: 0.23, ...options });
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.visible = false;

  const up = new Vector3();
  const center = new Vector3();
  const axis = new Vector3();
  const across = new Vector3();
  const relative = new Vector3();
  let count, offset;

  function intersect(a, b) {
    const from = a.dot(up) - offset,
      to = b.dot(up) - offset;
    if (from < 0 === to < 0) return;
    const point = points[count++];
    point.copy(a).lerp(b, from / (from - to));
    center.add(point);
    polygon.push(point);
  }

  return {
    mesh,
    material,
    update(plane, volume) {
      mesh.visible = Boolean(volume);
      if (!mesh.visible) return;
      up.fromArray(plane);
      offset = plane[3];
      count = 0;
      polygon.length = 0;
      center.set(0, 0, 0);
      rings.forEach((ring, r) =>
        ring.forEach((point, i) => {
          intersect(point, ring[(i + 1) % sides]);
          if (r) intersect(rings[r - 1][i], point);
        }),
      );
      if (count < 3) {
        mesh.visible = false;
        return;
      }
      center.divideScalar(count);
      axis
        .set(Math.abs(up.x) > 0.8 ? 0 : 1, Math.abs(up.x) > 0.8 ? 1 : 0, 0)
        .cross(up)
        .normalize();
      across.crossVectors(up, axis);
      for (const p of polygon) {
        relative.copy(p).sub(center);
        p.angle = Math.atan2(across.dot(relative), axis.dot(relative));
      }
      polygon.sort((a, b) => a.angle - b.angle);
      center.toArray(positions);
      up.toArray(normals);
      polygon.forEach((p, i) => {
        p.toArray(positions, (i + 1) * 3);
        up.toArray(normals, (i + 1) * 3);
        indices.set([0, i + 1, ((i + 1) % count) + 1], i * 3);
      });
      for (const [attribute, length] of [
        [vertices, (count + 1) * 3],
        [normal, (count + 1) * 3],
        [index, count * 3],
      ]) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, length);
        attribute.needsUpdate = true;
      }
      geometry.setDrawRange(0, count * 3);
    },
  };
}
