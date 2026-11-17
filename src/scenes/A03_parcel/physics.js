import { Matrix4, Quaternion, Vector3 } from 'three';
const matrix = new Matrix4(), p = new Vector3(), q = new Quaternion(), frame = new Quaternion(), yawRotation = new Quaternion();
const half = Math.SQRT1_2;
const parcelFaces = [[0, 0, 0, 1], [1, 0, 0, 0], [half, 0, 0, half], [-half, 0, 0, half], [0, half, 0, half], [0, -half, 0, half]];

function pathFrame(meta, distance) {
  const frames = meta.belt_path.frames;
  const sample = Math.max(0, Math.min(frames.length - 1, distance / meta.belt_path.length * (frames.length - 1)));
  const a = frames[Math.floor(sample)], b = frames[Math.min(Math.floor(sample) + 1, frames.length - 1)], t = sample % 1;
  const pose = a.map((v, i) => v + (b[i] - v) * t);
  matrix.set(pose[4], pose[5], pose[6], 0, pose[7], pose[8], pose[9], 0, pose[10], pose[11], pose[12], 0, 0, 0, 0, 1);
  frame.setFromRotationMatrix(matrix).normalize();
  return pose;
}

function placeParcel(runtime, index, distance) {
  const { meta, data } = runtime;
  const pose = pathFrame(meta, distance), lateral = (Math.random() - .5) * .18;
  q.fromArray(parcelFaces[Math.floor(Math.random() * (meta.soft[index] ? 2 : 6))]);
  const yaw = Math.random() * Math.PI * 2;
  q.premultiply(yawRotation.set(0, 0, Math.sin(yaw / 2), Math.cos(yaw / 2)));
  const r = matrix.makeRotationFromQuaternion(q).elements, size = meta.dimensions[index];
  const height = (Math.abs(r[2]) * size[0] + Math.abs(r[6]) * size[1] + Math.abs(r[10]) * size[2]) / 2 + .008;
  const x = pose[1] + pose[5] * lateral + pose[6] * height;
  const y = pose[2] + pose[8] * lateral + pose[9] * height;
  const z = pose[3] + pose[11] * lateral + pose[12] * height;
  q.premultiply(frame);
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
    const position = [x, y, z, q.w, q.x, q.y, q.z];
    joints.forEach((joint, i) => { data.qpos[joint] = position[i]; });
  }
  meta.parcel_v[index].forEach((v) => { data.qvel[v] = 0; data.qacc[v] = 0; data.qacc_warmstart[v] = 0; data.qfrc_applied[v] = 0; });
  meta.parcel_bodies[index].forEach((body) => data.xfrc_applied.fill(0, body * 6, body * 6 + 6));
}

function parcelCenter(runtime, index, position) {
  const { data, meta } = runtime;
  if (!meta.soft[index]) {
    for (let axis = 0; axis < 3; axis++) position[axis] = data.xpos[meta.objects[index] * 3 + axis];
    return;
  }
  const [start, count] = meta.parcel_vertices[index];
  position.fill(0);
  for (let vertex = start; vertex < start + count; vertex++) for (let axis = 0; axis < 3; axis++) position[axis] += data.flexvert_xpos[vertex * 3 + axis] / count;
}

function setBelt(runtime, running) {
  advanceBelt(runtime);
  const { meta, model } = runtime, speed = running ? runtime.beltSpeed : 0;
  meta.belts.forEach((geom, i) => meta.belt_fields[i].forEach((value, axis) => { model.geom_surfacevel[geom * 6 + axis] = value * speed; }));
  runtime.beltRunning = running;
}

function advanceBelt(runtime) {
  const time = runtime.data.time;
  if (runtime.beltRunning) runtime.beltDistance += Math.max(0, time - runtime.beltTime) * runtime.beltSpeed;
  runtime.beltTime = time;
}

export function initialize(runtime) {
  runtime.beltDistance = 0;
  runtime.beltTime = runtime.data.time;
  runtime.parcelCenters = runtime.meta.objects.map(() => [0, 0, 0]);
  runtime.parcelRadii = runtime.meta.dimensions.map((size) => Math.hypot(...size) / 2);
  runtime.nextRecycleAttempt = 0;
}

export function reset(runtime, objectsOnly, initial) {
  runtime.nextRecycleAttempt = 0;
  if (!initial) {
    const [start, end] = runtime.meta.belt_path.spawn;
    const distances = runtime.meta.objects.map((_, i, objects) => start + i * (end - start) / (objects.length - 1));
    for (let i = distances.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [distances[i], distances[j]] = [distances[j], distances[i]];
    }
    distances.forEach((distance, i) => placeParcel(runtime, i, distance + (Math.random() - .5) * .12));
  }
  if (!objectsOnly) {
    runtime.beltDistance = 0;
    runtime.beltTime = runtime.data.time;
    runtime.beltSpeed = runtime.meta.belt_speed;
    setBelt(runtime, true);
  }
}

export function afterSteps(runtime) {
  const { meta, data } = runtime;
  if (data.time < runtime.nextRecycleAttempt) return;
  runtime.nextRecycleAttempt = data.time + .1;
  const positions = runtime.parcelCenters, radii = runtime.parcelRadii;
  const [start, end] = meta.belt_path.spawn;
  positions.forEach((position, i) => parcelCenter(runtime, i, position));
  meta.objects.forEach((_, i) => {
    const [x, y, z] = positions[i];
    if (z >= .2 && Math.abs(x) <= 3.3 && Math.abs(y) <= 2.5) return;
    for (let attempt = 0; attempt < 32; attempt++) {
      const distance = start + Math.random() * (end - start);
      const entry = pathFrame(meta, distance);
      if (positions.some((position, j) => j !== i && Math.hypot(position[0] - entry[1], position[1] - entry[2], position[2] - entry[3]) < radii[i] + radii[j] + .12)) continue;
      placeParcel(runtime, i, distance);
      self.mj.mj_forward(runtime.model, data);
      parcelCenter(runtime, i, positions[i]);
      runtime.recycleCount++;
      break;
    }
  });
}

export function status(runtime, status) {
  advanceBelt(runtime);
  status.belt = runtime.beltRunning;
  status.beltSpeed = runtime.beltSpeed;
  status.beltOffset = runtime.beltDistance / runtime.meta.belt_repeat % 1;
  status.beltAngle = runtime.beltDistance / runtime.meta.belt_radius % (Math.PI * 2);
}

export function message(runtime, message) {
  if (message.type !== 'belt') return;
  advanceBelt(runtime);
  if (message.speed !== undefined) runtime.beltSpeed = message.speed;
  setBelt(runtime, message.value);
}
