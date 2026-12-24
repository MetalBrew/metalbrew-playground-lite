import { msg } from '../locales/index.js';
import { cameraAccessError } from '../vision/camera-access.js';

export function openGestureCamera(facingMode) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error(msg.camera.secureContext);
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 } },
  });
}

export function stopStream(stream) {
  stream?.getTracks().forEach((track) => track.stop());
}

export function cameraError(error) {
  if (/WebGPU|GPU adapter/i.test(error.message)) return msg.camera.requiresWebGPU;
  return cameraAccessError(error, error.message || undefined);
}
