import { msg } from '../locales/index.js';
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
