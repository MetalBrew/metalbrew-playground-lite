import { Matrix4, Quaternion } from 'three';
import { parcelCenter, randomParcelOrientation, setParcelPose } from '@lite/shared/parcel-pose.js';

const matrix = new Matrix4(),
  q = new Quaternion(),
  frame = new Quaternion();

function pathFrame(meta, distance) {
  const frames = meta.belt_path.frames;
  const sample = Math.max(
    0,
    Math.min(frames.length - 1, (distance / meta.belt_path.length) * (frames.length - 1)),
  );
  const a = frames[Math.floor(sample)],
    b = frames[Math.min(Math.floor(sample) + 1, frames.length - 1)],
    t = sample % 1;
  const pose = a.map((v, i) => v + (b[i] - v) * t);
  matrix.set(
    pose[4],
    pose[5],
    pose[6],
    0,
    pose[7],
    pose[8],
    pose[9],
    0,
    pose[10],
    pose[11],
    pose[12],
    0,
    0,
    0,
    0,
    1,
  );
  frame.setFromRotationMatrix(matrix).normalize();
  return pose;
}

function placeParcel(runtime, index, distance) {
  const { meta } = runtime;
  const pose = pathFrame(meta, distance),
    lateral = (Math.random() - 0.5) * 0.18;
  randomParcelOrientation(meta.soft[index], q);
  const r = matrix.makeRotationFromQuaternion(q).elements,
    size = meta.dimensions[index];
  const height =
    (Math.abs(r[2]) * size[0] + Math.abs(r[6]) * size[1] + Math.abs(r[10]) * size[2]) / 2 + 0.008;
  const x = pose[1] + pose[5] * lateral + pose[6] * height;
  const y = pose[2] + pose[8] * lateral + pose[9] * height;
  const z = pose[3] + pose[11] * lateral + pose[12] * height;
  q.premultiply(frame);
  setParcelPose(runtime, index, x, y, z, q);
}

function setBelt(runtime, running, speed = runtime.beltSpeed) {
  advanceBelt(runtime);
  runtime.beltSpeed = speed;
  const { meta, model } = runtime;
  const surfaceSpeed = running ? speed : 0;
  meta.belts.forEach((geom, i) =>
    meta.belt_fields[i].forEach((value, axis) => {
      model.geom_surfacevel[geom * 6 + axis] = value * surfaceSpeed;
    }),
  );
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
    const distances = runtime.meta.objects.map(
      (_, i, objects) => start + (i * (end - start)) / (objects.length - 1),
    );
    for (let i = distances.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [distances[i], distances[j]] = [distances[j], distances[i]];
    }
    distances.forEach((distance, i) => placeParcel(runtime, i, distance + (Math.random() - 0.5) * 0.12));
  }
  if (!objectsOnly) {
    runtime.beltDistance = 0;
    runtime.beltTime = runtime.data.time;
    setBelt(runtime, true, runtime.meta.belt_speed);
  }
}

export function afterSteps(runtime) {
  const { meta, data } = runtime;
  if (data.time < runtime.nextRecycleAttempt) return;
  runtime.nextRecycleAttempt = data.time + 0.1;
  const positions = runtime.parcelCenters,
    radii = runtime.parcelRadii;
  const [start, end] = meta.belt_path.spawn;
  positions.forEach((position, i) => parcelCenter(runtime, i, position));
  meta.objects.forEach((_, i) => {
    const [x, y, z] = positions[i];
    if (z >= 0.2 && Math.abs(x) <= 3.3 && Math.abs(y) <= 2.5) return;
    for (let attempt = 0; attempt < 32; attempt++) {
      const distance = start + Math.random() * (end - start);
      const entry = pathFrame(meta, distance);
      if (
        positions.some(
          (position, j) =>
            j !== i &&
            Math.hypot(position[0] - entry[1], position[1] - entry[2], position[2] - entry[3]) <
              radii[i] + radii[j] + 0.12,
        )
      )
        continue;
      placeParcel(runtime, i, distance);
      self.mj.mj_forward(runtime.model, data);
      parcelCenter(runtime, i, positions[i]);
      break;
    }
  });
}

export function status(runtime, status) {
  advanceBelt(runtime);
  status.belt = runtime.beltRunning;
  status.beltSpeed = runtime.beltSpeed;
  status.beltOffset = (runtime.beltDistance / runtime.meta.belt_repeat) % 1;
  status.beltAngle = (runtime.beltDistance / runtime.meta.belt_radius) % (Math.PI * 2);
}

export function message(runtime, message) {
  if (message.type !== 'belt') return;
  setBelt(runtime, message.value ?? runtime.beltRunning, message.speed);
}

export function transfer(source, target) {
  target.beltTime = source.beltTime;
  target.beltDistance = source.beltDistance;
  setBelt(target, source.beltRunning, source.beltSpeed);
}

export function bind(meta, { body, q, v, geom }) {
  const remap = (rows, ids) => rows.map((row) => row.map((i) => ids[i]));
  meta.parcel_bodies = remap(meta.parcel_bodies, body);
  meta.parcel_q = remap(meta.parcel_q, q);
  meta.parcel_v = remap(meta.parcel_v, v);
  meta.belts = meta.belts.map((i) => geom[i]);
  meta.belt = geom[meta.belt];
}
