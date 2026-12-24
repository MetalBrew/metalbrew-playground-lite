import { POSE_BYTES, PROTOCOL } from '../phone/pose.js';

const joints = 21;
const headerBytes = 24;
export const handPreviewBytes = headerBytes + joints * 8;

export function writeHandPreview(view, camera, sequence, time, width, height, points, pose) {
  const start = pose ? POSE_BYTES : 0;
  if (pose) new Uint8Array(view.buffer, 0, start).set(new Uint8Array(pose));
  view.setUint32(start, PROTOCOL, true);
  view.setUint32(start + 4, camera, true);
  view.setUint32(start + 8, sequence, true);
  view.setUint16(start + 12, width, true);
  view.setUint16(start + 14, height, true);
  view.setFloat64(start + 16, time, true);
  points.forEach(({ x, y }, i) => {
    const offset = start + headerBytes + i * 8;
    view.setFloat32(offset, x, true);
    view.setFloat32(offset + 4, y, true);
  });
  return view.buffer;
}

export function readHandPreview(buffer) {
  if (!(buffer instanceof ArrayBuffer)) return null;
  const start = buffer.byteLength - handPreviewBytes;
  if (start !== 0 && start !== POSE_BYTES) return null;
  const view = new DataView(buffer, start);
  if (view.getUint32(0, true) !== PROTOCOL) return null;
  const width = view.getUint16(12, true),
    height = view.getUint16(14, true),
    time = view.getFloat64(16, true);
  if (!width || !height || !Number.isFinite(time)) return null;
  const points = [];
  for (let i = 0; i < joints; i++) {
    const offset = headerBytes + i * 8;
    const x = view.getFloat32(offset, true),
      y = view.getFloat32(offset + 4, true);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    points.push({ x, y });
  }
  return { camera: view.getUint32(4, true), sequence: view.getUint32(8, true), time, width, height, points };
}
