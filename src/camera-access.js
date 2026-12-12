export function cameraAccessError(error, fallback = '无法打开相机，请重试') {
  switch (error.name) {
    case 'NotAllowedError': return '请在浏览器中允许访问相机后重试';
    case 'NotFoundError':
    case 'OverconstrainedError': return '找不到所选相机，请检查设备或切换相机';
    case 'NotReadableError': return '相机无法读取，请检查是否被其他应用占用';
    default: return fallback;
  }
}
