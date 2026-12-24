export const PROTOCOL = 4;
export const POSE_BYTES = 52;
export const STALE_MS = 300;

export function writePose(view, calibration, epoch, sequence, time, quaternion, position) {
  view.setUint32(0, PROTOCOL, true);
  view.setUint32(4, epoch, true);
  view.setUint32(8, sequence, true);
  view.setUint32(12, calibration, true);
  view.setFloat64(16, time, true);
  view.setFloat32(24, quaternion.w, true);
  view.setFloat32(28, quaternion.x, true);
  view.setFloat32(32, quaternion.y, true);
  view.setFloat32(36, quaternion.z, true);
  view.setFloat32(40, position.x, true);
  view.setFloat32(44, position.y, true);
  view.setFloat32(48, position.z, true);
  return view.buffer;
}

export function readPose(buffer, result) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength !== POSE_BYTES) return false;
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== PROTOCOL) return false;
  result.quaternion.set(
    view.getFloat32(28, true),
    view.getFloat32(32, true),
    view.getFloat32(36, true),
    view.getFloat32(24, true),
  );
  result.position.set(view.getFloat32(40, true), view.getFloat32(44, true), view.getFloat32(48, true));
  result.time = view.getFloat64(16, true);
  if (
    !Number.isFinite(result.time) ||
    ![result.position.x, result.position.y, result.position.z].every(Number.isFinite) ||
    !(Math.abs(result.quaternion.length() - 1) <= 0.02)
  )
    return false;
  result.calibration = view.getUint32(12, true);
  result.epoch = view.getUint32(4, true);
  result.sequence = view.getUint32(8, true);
  result.quaternion.normalize();
  return true;
}
