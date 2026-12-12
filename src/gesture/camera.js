import { cameraAccessError } from '../camera-access.js';

export function openGestureCamera(facingMode) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('请通过 localhost 或受信任的 HTTPS 打开页面以使用摄像头');
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 } },
  });
}

export function stopStream(stream) { stream?.getTracks().forEach((track) => track.stop()); }

export function cameraError(error) {
  if (/WebGPU|GPU adapter/i.test(error.message)) return '手势模型需要支持 WebGPU 的浏览器';
  return cameraAccessError(error, error.message || undefined);
}
