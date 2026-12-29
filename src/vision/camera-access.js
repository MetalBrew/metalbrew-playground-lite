import { msg } from '../locales/index.js';

export function openCamera({ deviceId, facingMode = 'environment', native = false } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) throw Error(msg.camera.secureContext);
  return navigator.mediaDevices.getUserMedia({
    video: {
      ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode }),
      ...(native
        ? { frameRate: { ideal: 30 } }
        : { width: { exact: 1280 }, height: { exact: 720 }, frameRate: { exact: 30 } }),
      resizeMode: { exact: 'none' },
    },
  });
}

export function cameraAccessError(error, fallback = msg.camera.openFailed) {
  switch (error.name) {
    case 'NotAllowedError':
      return msg.camera.permissionDenied;
    case 'NotFoundError':
    case 'OverconstrainedError':
      return msg.camera.notFound;
    case 'NotReadableError':
      return msg.camera.busy;
    default:
      return fallback;
  }
}
