export function openGestureCamera(facingMode) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('请通过 localhost 或受信任的 HTTPS 打开页面以使用摄像头');
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 } },
  });
}

export function stopStream(stream) { stream?.getTracks().forEach((track) => track.stop()); }

export function cameraError(error) {
  if (error.name === 'NotAllowedError') return '摄像头权限被拒绝，请在浏览器中允许访问';
  if (error.name === 'NotFoundError' || error.name === 'OverconstrainedError') return '找不到所选摄像头';
  if (error.name === 'NotReadableError') return '无法读取摄像头，请检查是否被其他应用占用';
  if (/WebGPU|GPU adapter/i.test(error.message)) return '手势模型需要 WebGPU，请检查电脑浏览器的硬件加速';
  return error.message || '无法启动摄像头';
}
