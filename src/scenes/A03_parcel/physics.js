import { Matrix4, Quaternion, Vector3 } from 'three';
const matrix = new Matrix4(), p = new Vector3(), q = new Quaternion();
const half = Math.SQRT1_2;
const parcelFaces = [[0, 0, 0, 1], [1, 0, 0, 0], [half, 0, 0, half], [-half, 0, 0, half], [0, half, 0, half], [0, -half, 0, half]];

function placeParcel(runtime, index, y) {
  const { meta, data } = runtime;
  const yaw = Math.random() * Math.PI * 2;
  q.fromArray(parcelFaces[Math.floor(Math.random() * (meta.soft[index] ? 2 : 6))]);
  q.premultiply(new Quaternion(0, 0, Math.sin(yaw / 2), Math.cos(yaw / 2)));
  const r = matrix.makeRotationFromQuaternion(q).elements;
  const size = meta.dimensions[index];
  const halfWidth = (Math.abs(r[0]) * size[0] + Math.abs(r[4]) * size[1] + Math.abs(r[8]) * size[2]) / 2;
  const halfHeight = (Math.abs(r[2]) * size[0] + Math.abs(r[6]) * size[1] + Math.abs(r[10]) * size[2]) / 2;
  const x = 0.36 + (Math.random() * 2 - 1) * Math.max(0, 0.16 - halfWidth - 0.006);
  const z = 0.8 + halfHeight + 0.003;
  const joints = meta.parcel_q[index];
  if (meta.soft[index]) {
    meta.parcel_local[index].forEach((point, node) => {
      p.fromArray(point).applyQuaternion(q);
      const rest = meta.parcel_rest[index][node];
      data.qpos[joints[node * 3]] = p.x + x - rest[0];
      data.qpos[joints[node * 3 + 1]] = p.y + y - rest[1];
      data.qpos[joints[node * 3 + 2]] = p.z + z - rest[2];
    });
  } else {
    const pose = [x, y, z, q.w, q.x, q.y, q.z];
    joints.forEach((joint, i) => { data.qpos[joint] = pose[i]; });
  }
  meta.parcel_v[index].forEach((v) => { data.qvel[v] = 0; data.qacc[v] = 0; data.qacc_warmstart[v] = 0; data.qfrc_applied[v] = 0; });
  meta.parcel_bodies[index].forEach((body) => data.xfrc_applied.fill(0, body * 6, body * 6 + 6));
}

function parcelCenter(runtime, index) {
  const { data, meta } = runtime;
  if (!meta.soft[index]) return data.xpos.slice(meta.objects[index] * 3, meta.objects[index] * 3 + 3);
  const [start, count] = meta.parcel_vertices[index];
  const position = [0, 0, 0];
  for (let vertex = start; vertex < start + count; vertex++) for (let axis = 0; axis < 3; axis++) position[axis] += data.flexvert_xpos[vertex * 3 + axis] / count;
  return position;
}

export function reset(runtime, objectsOnly, initial) {
  const { meta, model } = runtime;
    if (!initial) meta.objects.forEach((_, i) => placeParcel(runtime, i, -0.45 + i * 0.55 + (Math.random() - 0.5) * 0.2));
    if (!objectsOnly) {
      runtime.beltSpeed = meta.belt_speed;
      model.geom_surfacevel[meta.belt * 6 + 1] = runtime.beltSpeed;
    }
}

export function afterSteps(runtime) {
  const { data, meta } = runtime;
  if (runtime.name === 'A03_parcel') {
    const positions = meta.objects.map((_, i) => parcelCenter(runtime, i));
    meta.objects.forEach((_, i) => {
      const [x, y, z] = positions[i];
      if (z < 0.28 || (y > 1 && z < 0.8) || Math.abs(x) > 1.5 || Math.abs(y) > 1.8) {
        const radius = Math.hypot(...meta.dimensions[i]) / 2;
        if (positions.some((position, j) => j !== i && position[2] > 0.7 && Math.abs(position[1] + 0.75) < radius + Math.hypot(...meta.dimensions[j]) / 2 + 0.015)) return;
        placeParcel(runtime, i, -0.75);
        mj.mj_forward(runtime.model, data);
        positions[i] = parcelCenter(runtime, i);
        runtime.recycleCount++;
      }
    });
  }
}

export function status(runtime, status) {
  status.belt = runtime.model.geom_surfacevel[runtime.meta.belt * 6 + 1] !== 0;
  status.beltSpeed = runtime.beltSpeed;
}
export function message(runtime, message) {
  if (message.type !== 'belt') return;
  if (message.speed !== undefined) runtime.beltSpeed = message.speed;
  runtime.model.geom_surfacevel[runtime.meta.belt * 6 + 1] = message.value ? runtime.beltSpeed : 0;
}
