import { openRobot } from './connection.js';
import { openCamera } from './browser-camera.js';
import { locale, msg } from '../locales/index.js';

const connected = new Map();
let serial = 0;
export const cameraEvents = new EventTarget();
const changed = () => cameraEvents.dispatchEvent(new Event('change'));
export const realCameras = () => [...connected.values()];

function attach(connection, nodeName, { name, label, note, fov, rotation = 0, track }) {
  const id = 'Cam' + ++serial;
  const video = document.createElement('video');
  video.muted = video.playsInline = true;
  video.srcObject = new MediaStream([track]);
  const ready = video.play();
  const timer = setTimeout(() => removeCamera(id), 10000);
  ready.then(
    () => clearTimeout(timer),
    () => {
      clearTimeout(timer);
      removeCamera(id);
    },
  );
  track.onended = () => removeCamera(id);
  connected.set(id, {
    id,
    nodeName,
    label,
    name,
    note,
    fov,
    rotation,
    connection,
    video,
    ready,
    excluded: new Set(),
  });
}
function detach({ id, video }) {
  connected.delete(id);
  const [track] = video.srcObject.getTracks();
  track.onended = null;
  track.stop();
  video.srcObject = null;
}
function clear(connection) {
  const cameras = realCameras().filter((c) => c.connection === connection);
  cameras.forEach(detach);
  if (cameras.length) changed();
}
const local = { disconnect: () => clear(local) };
export function hasLocalCamera(deviceId) {
  return realCameras().some((c) => c.connection === local && c.name === deviceId);
}
export async function addLocalCamera(deviceId, signal) {
  if (hasLocalCamera(deviceId)) return;
  const stream = await openCamera(deviceId);
  const [track] = stream.getVideoTracks();
  if (signal.aborted || hasLocalCamera(deviceId)) return track.stop();
  attach(local, locale === 'zh' ? '本机' : 'This device', { name: deviceId, label: track.label, track });
  changed();
}
export function removeCamera(id) {
  const camera = connected.get(id);
  if (!camera) return;
  const { connection, name } = camera;
  detach(camera);
  if (!realCameras().some((c) => c.connection === connection)) void connection.disconnect();
  else if (connection !== local) connection.request('remove', { name }).catch(() => connection.close());
  changed();
}

export function cameraSession(connection) {
  return {
    attach({ cameras, nodeName }) {
      if (!cameras.length) throw Error(msg.robot.offline);
      for (const camera of cameras) attach(connection, nodeName, camera);
      changed();
    },
    onControl({ event, name, rotation, fov }) {
      const camera = realCameras().find((c) => c.connection === connection && c.name === name);
      if (!camera) return;
      if (event === 'camera-ended') removeCamera(camera.id);
      if (event === 'camera-rotation') {
        camera.rotation = rotation;
        camera.fov = fov;
        changed();
      }
    },
    onClose: () => clear(connection),
  };
}

export async function pairCameras(code, signal) {
  const connection = openRobot({ cameraNode: true });
  const cancel = () => connection.close();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    await connection.connect({ code, cameras: cameraSession(connection) });
    signal.throwIfAborted();
  } catch (e) {
    connection.close();
    throw e;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}
window.addEventListener('pagehide', (e) => {
  if (!e.persisted)
    for (const connection of new Set(realCameras().map((c) => c.connection))) void connection.disconnect();
});
