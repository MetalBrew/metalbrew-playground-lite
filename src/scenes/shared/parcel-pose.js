import { Quaternion, Vector3 } from 'three';

const p = new Vector3(),
  yawRotation = new Quaternion();
const half = Math.SQRT1_2;
const parcelFaces = [
  [0, 0, 0, 1],
  [1, 0, 0, 0],
  [half, 0, 0, half],
  [-half, 0, 0, half],
  [0, half, 0, half],
  [0, -half, 0, half],
];

export function randomParcelOrientation(soft, q) {
  q.fromArray(parcelFaces[Math.floor(Math.random() * (soft ? 2 : 6))]);
  const yaw = Math.random() * Math.PI * 2;
  q.premultiply(yawRotation.set(0, 0, Math.sin(yaw / 2), Math.cos(yaw / 2)));
}

export function setParcelPose(runtime, index, x, y, z, rotation) {
  const { meta, data } = runtime;
  const joints = meta.parcel_q[index];
  if (meta.soft[index]) {
    meta.parcel_local[index].forEach((point, node) => {
      p.fromArray(point).applyQuaternion(rotation);
      const rest = meta.parcel_rest[index][node];
      data.qpos[joints[node * 3]] = p.x + x - rest[0];
      data.qpos[joints[node * 3 + 1]] = p.y + y - rest[1];
      data.qpos[joints[node * 3 + 2]] = p.z + z - rest[2];
    });
  } else {
    const position = [x, y, z, rotation.w, rotation.x, rotation.y, rotation.z];
    joints.forEach((joint, i) => {
      data.qpos[joint] = position[i];
    });
  }
  meta.parcel_v[index].forEach((v) => {
    data.qvel[v] = 0;
    data.qacc[v] = 0;
    data.qacc_warmstart[v] = 0;
    data.qfrc_applied[v] = 0;
  });
  meta.parcel_bodies[index].forEach((body) => data.xfrc_applied.fill(0, body * 6, body * 6 + 6));
}

export function parcelCenter(runtime, index, position) {
  const { data, meta } = runtime;
  if (!meta.soft[index]) {
    for (let axis = 0; axis < 3; axis++) position[axis] = data.xpos[meta.objects[index] * 3 + axis];
    return;
  }
  const [start, count] = meta.parcel_vertices[index];
  position.fill(0);
  for (let vertex = start; vertex < start + count; vertex++)
    for (let axis = 0; axis < 3; axis++) position[axis] += data.flexvert_xpos[vertex * 3 + axis] / count;
}
