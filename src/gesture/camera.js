import { msg } from '../locales/index.js';
import { cameraAccessError } from '../vision/camera-access.js';

export function stopStream(stream) {
  stream?.getTracks().forEach((track) => track.stop());
}

export function cameraError(error) {
  if (/WebGPU|GPU adapter/i.test(error.message)) return msg.camera.requiresWebGPU;
  return cameraAccessError(error, error.message || undefined);
}
