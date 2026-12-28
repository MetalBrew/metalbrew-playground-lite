import { Box3, Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import { raster } from './mesh.js';

const axes = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)];

async function searchMesh(mesh) {
  if (mesh.triangles.length <= 3 * 2000) return mesh;
  if (mesh.search) return mesh.search;
  const { MeshoptSimplifier } = await import('meshoptimizer/simplifier');
  await MeshoptSimplifier.ready;
  const [triangles] = MeshoptSimplifier.simplify(mesh.triangles, mesh.vertices, 3, 3 * 2000, 0.005);
  if (!triangles.length || triangles.length === mesh.triangles.length) {
    mesh.search = { vertices: mesh.vertices, triangles: mesh.triangles };
    return mesh.search;
  }
  const [remap, count] = MeshoptSimplifier.compactMesh(triangles);
  const vertices = new Float32Array(count * 3);
  for (let i = 0; i < remap.length; i++) {
    if (remap[i] >= count) continue;
    vertices.set(mesh.vertices.subarray(3 * i, 3 * i + 3), 3 * remap[i]);
  }
  mesh.search = { vertices, triangles };
  return mesh.search;
}

function pose([x, y, z, w, i, j, k]) {
  return { position: new Vector3(x, y, z), rotation: new Quaternion(i, j, k, w).normalize() };
}

function observation(data, side, [f, cx, cy, width, height, ...extrinsics]) {
  const { position, rotation } = pose(extrinsics);
  const camera = new Matrix4().makeRotationFromQuaternion(rotation).setPosition(position);
  const mid = (side - 1) / 2;
  const ray = new Vector3((mid - cx) / f, (mid - cy) / f, 1);
  let area = 0, measured = 0;
  for (const z of data) {
    if (z) area++;
    if (z > 0) measured++;
  }
  if (!area || f <= 0 || width <= 0 || height <= 0) throw Error('Invalid mask or camera');
  const dx = width / (2 * f), dy = height / (2 * f);
  const planes = [
    new Vector3(1, 0, dx - ray.x), new Vector3(-1, 0, dx + ray.x),
    new Vector3(0, 1, dy - ray.y), new Vector3(0, -1, dy + ray.y),
  ].map((normal) => normal.applyQuaternion(rotation));
  return {
    data, f, cx, cy, ray: ray.applyQuaternion(rotation), area, measured, camera,
    inverse: camera.clone().invert(), span: Math.max(dx, dy), planes, position,
  };
}

function seeds(vertices, views, symmetry) {
  const normal = new Matrix3().multiplyScalar(0);
  const offset = new Vector3();
  for (const { planes, position } of views) {
    for (const n of planes) {
      offset.addScaledVector(n, n.dot(position));
      for (let i = 0; i < 3; i++)
        for (let j = 0; j < 3; j++) normal.elements[3 * i + j] += n.getComponent(i) * n.getComponent(j);
    }
  }
  normal.invert();
  return orientations(symmetry).map((rotation) => {
    const position = offset.clone(), inverse = rotation.clone().invert();
    const direction = new Vector3();
    for (const { planes } of views) {
      for (const plane of planes) {
        const { x, y, z } = direction.copy(plane).applyQuaternion(inverse);
        let support = Infinity;
        for (let i = 0; i < vertices.length; i += 3)
          support = Math.min(support, x * vertices[i] + y * vertices[i + 1] + z * vertices[i + 2]);
        position.addScaledVector(plane, -support);
      }
    }
    return { position: position.applyMatrix3(normal), rotation };
  });
}

function orientations(symmetry) {
  const rotations = [], directions = [];
  for (const up of [axes[2], axes[0], axes[1]]) {
    for (const sign of [1, -1]) {
      const base = new Quaternion().setFromUnitVectors(up.clone().multiplyScalar(sign), axes[2]);
      const count = up === axes[2] ? 12 : 8;
      for (let i = 0; i < count; i++) {
        const q = new Quaternion().setFromAxisAngle(axes[2], (2 * Math.PI * i) / count).multiply(base);
        if (symmetry) {
          const direction = symmetry.clone().applyQuaternion(q);
          if (directions.some((v) => v.dot(direction) > 0.99999)) continue;
          directions.push(direction);
        }
        rotations.push(q);
      }
    }
  }
  return rotations;
}

export async function estimate(mesh, frame, side, height, params) {
  const size = side * side, count = frame.length / size;
  if (
    !(frame instanceof Float32Array) || side !== height || side > 128 ||
    !Number.isInteger(count) || count < 1 || count > 8 ||
    ![0, 7].includes(params.length - count * 12)
  )
    throw Error('Invalid CAD observations');
  const views = Array.from({ length: count }, (_, i) =>
    observation(frame.subarray(i * size, (i + 1) * size), side, params.slice(i * 12, i * 12 + 12)));
  const anchor = views.reduce((a, b) =>
    b.measured > a.measured || (b.measured === a.measured && b.area > a.area) ? b : a,
  );
  const initial = params.length > count * 12 && pose(params.slice(-7));
  const symmetry = axes['xyz'.indexOf(mesh.symmetry)];
  const coarse = await searchMesh(mesh);
  const bounds = new Box3().setFromArray(coarse.vertices);
  const center = bounds.getCenter(new Vector3());
  const diameter = bounds.getSize(new Vector3()).length();
  const projected = new Float64Array(mesh.vertices.length);
  const image = anchor.measured ? new Float32Array(size) : new Uint8Array(size);
  const errors = new Float32Array(size);
  const stride = Math.max(1, Math.floor(Math.sqrt(anchor.measured / 256)));
  const model = new Matrix4(), transform = new Matrix4();
  function score(candidate, { minimum = 0, details, alignDepth } = {}) {
    const geometry = details ? mesh : coarse;
    model.makeRotationFromQuaternion(candidate.rotation).setPosition(candidate.position);
    let sum = 0;
    for (let v = 0; v < count; v++) {
      if (sum + count - v <= minimum * count) return 0;
      const view = views[v];
      transform.multiplyMatrices(view.inverse, model);
      if (!raster(geometry, side, side, view, transform, projected, image)) return -1;
      let area = 0, overlap = 0, penalty = 0, n = 0;
      for (let i = 0; i < size; i++) {
        const z = view.data[i];
        if (!image[i] || Number.isNaN(z)) continue;
        area++;
        if (!z) continue;
        overlap++;
        if (z > 0) {
          const error = Math.abs(z - 1 / image[i]);
          const d = error / Math.max(diameter / 64, z / view.f);
          penalty += d * d / (1 + d * d);
          if (details) errors[n++] = error;
        }
      }
      const iou = overlap / (area + view.area - overlap);
      sum += iou * (1 - 0.5 * penalty / view.area);
      if (alignDepth && view === anchor) {
        for (let y = 0; y < size; y += side * stride)
          for (let i = y; i < y + side; i += stride)
            if (image[i] && view.data[i] > 0) errors[n++] = view.data[i] - 1 / image[i];
        if (n) candidate.shift = errors.subarray(0, n).sort()[n >> 1];
      }
      if (details) {
        details.iou.push(iou);
        details.depth_error_m.push(n ? errors.subarray(0, n).sort()[n >> 1] : undefined);
      }
    }
    return sum / count;
  }

  const candidates = initial ? [initial] : seeds(coarse.vertices, views, symmetry);
  const { ray } = anchor;
  for (const candidate of candidates) {
    candidate.score = score(candidate, { alignDepth: !initial && anchor.measured });
    const shift = candidate.shift;
    if (!shift || Math.abs(shift) >= diameter) continue;
    const adjusted = {
      position: candidate.position.clone().addScaledVector(ray, shift),
      rotation: candidate.rotation,
    };
    const value = score(adjusted, { minimum: candidate.score });
    if (value > candidate.score) {
      candidate.position = adjusted.position;
      candidate.score = value;
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const moves = [0, 1].map((i) => new Vector3().setFromMatrixColumn(anchor.camera, i));
  let best = candidates[0];
  for (let i = 0; i < Math.min(2, candidates.length) && best.score < 0.995; i++) {
    let current = candidates[i];
    if (current.score <= 0) break;
    const steps = initial ? [0.08, 0.04, 0.02, 0.01] : [0.32, 0.16, 0.08, 0.04, 0.02, 0.01];
    for (const step of steps) {
      const origin = center.clone().applyQuaternion(current.rotation).add(current.position);
      const z = origin.applyMatrix4(anchor.inverse).z;
      const span = anchor.span * z;
      for (let k = 0; k < 6; k++) {
        if (k < 3 && axes[k] === symmetry) continue;
        const { position, rotation } = current;
        for (const sign of [1, -1]) {
          const amount = sign * step;
          const trial = { position: position.clone(), rotation };
          if (k < 3) {
            trial.rotation = rotation.clone().multiply(new Quaternion().setFromAxisAngle(axes[k], amount));
            trial.position
              .add(center.clone().applyQuaternion(rotation))
              .sub(center.clone().applyQuaternion(trial.rotation));
          } else if (k === 5) {
            trial.position.addScaledVector(ray, amount * (anchor.measured ? span : z) / 2);
          } else {
            trial.position.addScaledVector(moves[k - 3], amount * span / 2);
          }
          trial.score = score(trial, { minimum: current.score });
          if (trial.score > current.score) current = trial;
        }
      }
      if (current.score >= 0.995) break;
    }
    if (current.score > best.score) best = current;
  }
  function measurement(candidate) {
    const { x, y, z, w } = candidate.rotation;
    const result = {
      pose: [...candidate.position.toArray(), w, x, y, z],
      iou: [], depth_error_m: [], symmetry: mesh.symmetry,
    };
    result.score = score(candidate, { details: result });
    return result;
  }
  let result = measurement(best);
  if (mesh.vertices !== coarse.vertices && best !== candidates[0]) {
    const prior = measurement(candidates[0]);
    if (prior.score > result.score) result = prior;
  }
  if (result.score <= 0) throw Error('No CAD overlap');
  return result;
}
