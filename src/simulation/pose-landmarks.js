import { Matrix3, Vector3 } from 'three';

// Both the studio and RUA report the robot's own links in the base frame.
export function landmarkIds(body) {
  const ids = { base: body('base_link'), waist: body('waist_pitch_link'), head: body('head_pitch_link') };
  for (const side of ['left', 'right']) {
    ids[side + '_shoulder'] = body(side + '_shoulder_pitch_link');
    ids[side + '_elbow'] = body(side + '_elbow_link');
    ids[side + '_wrist'] = body(side + '_wrist_pitch_link');
  }
  return ids;
}

export function baseFrame(data, base) {
  const origin = new Vector3().fromArray(data.xpos, 3 * base);
  // MuJoCo stores row-major matrices. Three reads the transpose.
  const inverse = new Matrix3().fromArray(data.xmat, 9 * base);
  const local = (v) => v.applyMatrix3(inverse).toArray();
  const position = (values, id) => local(new Vector3().fromArray(values, 3 * id).sub(origin));
  const direction = (values, offset, stride = 1) =>
    local(new Vector3(values[offset], values[offset + stride], values[offset + 2 * stride]));
  return { position, direction };
}

export function measureLandmarks(data, ids, frame = baseFrame(data, ids.base)) {
  const landmarks = {};
  for (const [name, id] of Object.entries(ids))
    if (id >= 0) landmarks[name] = frame.position(data.xpos, id).map((x) => +x.toFixed(4));
  const head_forward =
    ids.head >= 0 ? frame.direction(data.xmat, 9 * ids.head, 3).map((x) => +x.toFixed(4)) : null;
  return { landmarks, head_forward };
}
