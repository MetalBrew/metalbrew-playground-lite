import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  InstancedMesh,
  LatheGeometry,
  Mesh,
  MeshPhysicalMaterial,
  Object3D,
  Vector2,
  Vector3,
} from 'three';
import { splashCapacity, splashStride } from './physics.js';

const jetRings = 96;
const maxRings = jetRings + 2 + splashCapacity * 2;
const sides = 12;
const radial = Array.from({ length: sides }, (_, side) => {
  const angle = (side * 2 * Math.PI) / sides;
  return [Math.cos(angle), Math.sin(angle)];
});

export function waterMaterial(options = {}) {
  const material = new MeshPhysicalMaterial({
    color: 0xb3e6ec,
    metalness: 0.02,
    roughness: 0.06,
    clearcoat: 0.8,
    clearcoatRoughness: 0.045,
    transparent: true,
    opacity: 0.76,
    ...options,
  });
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <alphamap_fragment>',
        `
      #ifdef USE_ALPHAMAP
        float coverage = texture2D(alphaMap, vAlphaMapUv).r;
        float wet = smoothstep(.09, .20, coverage);
        float rim = wet * (1.0 - smoothstep(.21, .44, coverage));
        diffuseColor.a *= wet * (.58 + .28 * rim);
        if (diffuseColor.a < .012) discard;
      #endif
    `,
      )
      .replace(
        '#include <opaque_fragment>',
        `
      float edge = 1.0 - saturate(dot(normalize(vViewPosition), normal));
      diffuseColor.a *= mix(0.52, 1.0, edge * edge);
      #include <opaque_fragment>
    `,
      );
  };
  return material;
}

function updateRange(attribute, count) {
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, count * attribute.itemSize);
  attribute.needsUpdate = true;
}

function waterTubes(material) {
  const shape = new BufferGeometry();
  const vertices = new Float32Array(maxRings * sides * 3);
  const normals = new Float32Array(vertices.length);
  const index = [];
  for (let ring = 0; ring < maxRings - 1; ring++) {
    for (let side = 0; side < sides; side++) {
      const a = ring * sides + side;
      const b = ring * sides + ((side + 1) % sides);
      index.push(a, b, b + sides, a, b + sides, a + sides);
    }
  }
  shape.setIndex(index);
  shape.setAttribute('position', new BufferAttribute(vertices, 3).setUsage(DynamicDrawUsage));
  shape.setAttribute('normal', new BufferAttribute(normals, 3).setUsage(DynamicDrawUsage));
  const mesh = new Mesh(shape, material);
  mesh.name = 'thermos_water_jet';
  mesh.frustumCulled = false;
  mesh.visible = false;

  const center = new Vector3();
  const tangent = new Vector3();
  const across = new Vector3();
  const other = new Vector3();
  const normal = new Vector3();
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const d = new Vector3();
  let ring = 0;

  function writeRing(radius, phase, amplitude) {
    for (let side = 0; side < sides; side++) {
      const [cos, sin] = radial[side];
      normal.copy(across).multiplyScalar(cos).addScaledVector(other, sin);
      const offset = (ring * sides + side) * 3;
      normal.toArray(normals, offset);
      const ripple = amplitude ? 1 + amplitude * Math.sin(phase + (side * 2 * Math.PI) / sides) : 1;
      normal
        .multiplyScalar(radius * ripple)
        .add(center)
        .toArray(vertices, offset);
    }
    ring++;
  }

  function append(samples, size, time, jet = false) {
    if (size < 2) return;
    const resolution = jet ? Math.min(jetRings, (size - 1) * 2 + 1) : size;
    for (let i = 0; i < resolution; i++) {
      const path = (i * (size - 1)) / (resolution - 1);
      const j = Math.min(size - 2, Math.floor(path));
      const t = path - j;
      const t2 = t * t,
        t3 = t2 * t;
      const k = 4 * j;
      a.fromArray(samples, 4 * Math.max(0, j - 1));
      b.fromArray(samples, k);
      c.fromArray(samples, k + 4);
      d.fromArray(samples, 4 * Math.min(size - 1, j + 2));
      center
        .copy(a)
        .multiplyScalar(-0.5 * t3 + t2 - 0.5 * t)
        .addScaledVector(b, 1.5 * t3 - 2.5 * t2 + 1)
        .addScaledVector(c, -1.5 * t3 + 2 * t2 + 0.5 * t)
        .addScaledVector(d, 0.5 * t3 - 0.5 * t2);
      tangent
        .copy(a)
        .multiplyScalar(-1.5 * t2 + 2 * t - 0.5)
        .addScaledVector(b, 4.5 * t2 - 5 * t)
        .addScaledVector(c, -4.5 * t2 + 4 * t + 0.5)
        .addScaledVector(d, 1.5 * t2 - t)
        .normalize();
      if (!i) across.set(Math.abs(tangent.x) > 0.85 ? 0 : 1, Math.abs(tangent.x) > 0.85 ? 1 : 0, 0);
      across.addScaledVector(tangent, -across.dot(tangent)).normalize();
      other.crossVectors(tangent, across);
      const radius = samples[k + 3] + (samples[k + 7] - samples[k + 3]) * t;
      if (!i) writeRing(0, 0, 0);
      writeRing(radius, i * 0.81 - time * 23, jet ? 0.03 * Math.min(i / 3, 1) : 0);
    }
    writeRing(0, 0, 0);
  }

  return {
    mesh,
    append,
    clear() {
      ring = 0;
    },
    finish() {
      mesh.visible = ring > 1;
      if (!mesh.visible) return;
      shape.setDrawRange(0, (ring - 1) * sides * 6);
      updateRange(shape.attributes.position, ring * sides);
      updateRange(shape.attributes.normal, ring * sides);
    },
  };
}

function waterSplash(material, tubes) {
  const profile = [
    new Vector2(0, -0.82),
    new Vector2(0.32, -0.38),
    new Vector2(1, -0.04),
    new Vector2(0.75, 0.13),
    new Vector2(0, 0.25),
  ];
  const segments = 6;
  const areaFactor = (segments * Math.sin((2 * Math.PI) / segments)) / 6;
  const unitVolume = profile.slice(1).reduce((volume, { x, y }, i) => {
    const before = profile[i];
    return volume + areaFactor * (y - before.y) * (before.x ** 2 + before.x * x + x ** 2);
  }, 0);
  const mesh = new InstancedMesh(new LatheGeometry(profile, segments), material, splashCapacity);
  mesh.name = 'thermos_water';
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  const transform = new Object3D();
  const direction = new Vector3();
  const axis = new Vector3(0, 1, 0);
  const speed = new Float32Array(splashCapacity);
  const next = new Int16Array(splashCapacity);
  const prev = new Int16Array(splashCapacity);
  const nextGap = new Float32Array(splashCapacity);
  const prevGap = new Float32Array(splashCapacity);
  const connected = new Uint8Array(splashCapacity);
  const samples = new Float32Array(splashCapacity * 4);

  function findLinks(packets, count) {
    next.fill(-1, 0, count);
    prev.fill(-1, 0, count);
    nextGap.fill(Infinity, 0, count);
    prevGap.fill(Infinity, 0, count);
    for (let i = 0; i < count; i++) {
      const k = i * splashStride;
      speed[i] = Math.hypot(packets[k + 3], packets[k + 4], packets[k + 5]);
    }
    for (let i = 0; i < count; i++) {
      const a = i * splashStride;
      const ax = packets[a + 3],
        ay = packets[a + 4],
        az = packets[a + 5];
      for (let j = i + 1; j < count; j++) {
        const b = j * splashStride;
        const dx = packets[b] - packets[a],
          dy = packets[b + 1] - packets[a + 1],
          dz = packets[b + 2] - packets[a + 2];
        const gap2 = dx * dx + dy * dy + dz * dz;
        const limit = Math.min(0.035, 0.006 + 0.018 * Math.min(speed[i], speed[j]));
        if (gap2 < 0.001 ** 2 || gap2 > limit * limit) continue;
        const bx = packets[b + 3],
          by = packets[b + 4],
          bz = packets[b + 5];
        if (ax * bx + ay * by + az * bz < 0.5 * speed[i] * speed[j]) continue;
        const alongA = dx * ax + dy * ay + dz * az;
        const alongB = dx * bx + dy * by + dz * bz;
        const halfGap = 0.5 * Math.sqrt(gap2);
        if (
          alongA * alongB <= 0 ||
          Math.abs(alongA) < halfGap * speed[i] ||
          Math.abs(alongB) < halfGap * speed[j]
        )
          continue;
        const from = alongA > 0 ? i : j;
        const to = alongA > 0 ? j : i;
        if (gap2 < nextGap[from]) {
          next[from] = to;
          nextGap[from] = gap2;
        }
        if (gap2 < prevGap[to]) {
          prev[to] = from;
          prevGap[to] = gap2;
        }
      }
    }
    for (let i = 0; i < count; i++) {
      if (next[i] >= 0 && prev[next[i]] !== i) next[i] = -1;
      if (prev[i] >= 0 && next[prev[i]] !== i) prev[i] = -1;
    }
  }

  function update(packets, time) {
    const count = packets.length / splashStride;
    connected.fill(0, 0, count);
    findLinks(packets, count);
    for (let i = 0; i < count; i++) {
      if (prev[i] >= 0 || next[i] < 0) continue;
      let size = 0;
      for (let j = i; j >= 0; j = next[j]) {
        const packet = j * splashStride;
        const offset = size++ * 4;
        samples[offset] = packets[packet];
        samples[offset + 1] = packets[packet + 1];
        samples[offset + 2] = packets[packet + 2];
        const before = prev[j] >= 0 ? Math.sqrt(prevGap[j]) : Math.sqrt(nextGap[j]);
        const after = next[j] >= 0 ? Math.sqrt(nextGap[j]) : before;
        const spacing = Math.max(0.006, (before + after) * 0.5);
        samples[offset + 3] = Math.sqrt(packets[packet + 6] / (Math.PI * spacing));
        connected[j] = 1;
      }
      tubes.append(samples, size, time);
    }
    let droplets = 0;
    for (let j = 0; j < count; j++) {
      if (connected[j]) continue;
      const i = j * splashStride;
      transform.position.fromArray(packets, i);
      direction.fromArray(packets, i + 3);
      const velocity = speed[j];
      const stretch = 1.6 + Math.min(2, velocity * 0.85);
      const radius = Math.cbrt(packets[i + 6] / (unitVolume * stretch));
      transform.quaternion.setFromUnitVectors(
        axis,
        velocity > 0.0001 ? direction.multiplyScalar(1 / velocity) : axis,
      );
      transform.scale.set(radius, radius * stretch, radius);
      transform.updateMatrix();
      mesh.setMatrixAt(droplets++, transform.matrix);
    }
    mesh.count = droplets;
    if (mesh.count) updateRange(mesh.instanceMatrix, mesh.count);
  }
  return { mesh, update };
}

export function waterFlow(options) {
  const material = waterMaterial(options);
  const tubes = waterTubes(material);
  const splash = waterSplash(material, tubes);
  return {
    meshes: [tubes.mesh, splash.mesh],
    update(state, time) {
      tubes.clear();
      tubes.append(state.jet, state.jet.length / 4, time, true);
      splash.update(state.packets, time);
      tubes.finish();
    },
  };
}
