import { Matrix4, PerspectiveCamera, Quaternion, Vector3, WebGLRenderTarget } from 'three';

const width = 320, height = 240;

export function createWristCameraView({ renderer, scene }, refresh, reportError) {
  const camera = new PerspectiveCamera(100, width / height, .005, 5);
  const target = new WebGLRenderTarget(width, height);
  const matrix = new Matrix4(), upright = new Matrix4();
  const localPosition = new Vector3(), localRotation = new Quaternion();
  const forward = new Vector3(), lookAt = new Vector3(), worldUp = new Vector3(0, 1, 0);
  const buffers = [0, 1].map(() => ({ pixels: new Uint8Array(width * height * 4), image: new ImageData(width, height) }));
  let pending = false, requested = false, failed = false, disposed = false, lastFrame = -Infinity;

  async function capture(visual, { side, mount, canvas }, level) {
    const body = visual.bodies[mount.body];
    if (!body) throw new Error('找不到腕部相机的安装体');
    const { position, quaternion, fov } = mount;
    localPosition.fromArray(position);
    localRotation.set(quaternion[1], quaternion[2], quaternion[3], quaternion[0]);
    matrix.makeRotationFromQuaternion(localRotation).setPosition(localPosition).premultiply(body.matrixWorld);
    matrix.decompose(camera.position, camera.quaternion, camera.scale);
    if (level) {
      forward.set(0, 0, -1).applyQuaternion(camera.quaternion);
      if (Math.abs(forward.dot(worldUp)) < .999) {
        lookAt.copy(camera.position).add(forward);
        camera.quaternion.setFromRotationMatrix(upright.lookAt(camera.position, lookAt, worldUp));
      }
    }
    camera.fov = fov;
    camera.updateProjectionMatrix();

    const { pixels, image } = buffers[side], previous = renderer.getRenderTarget();
    let reading;
    try {
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      reading = renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height, pixels);
    } finally {
      renderer.setRenderTarget(previous);
    }
    await reading;
    if (disposed || !canvas.isConnected) return;
    const stride = width * 4;
    for (let row = 0; row < height; row++) {
      const from = (height - row - 1) * stride;
      image.data.set(pixels.subarray(from, from + stride), row * stride);
    }
    canvas.getContext('2d').putImageData(image, 0, 0);
  }

  return {
    update(visual, views, level, force) {
      if (disposed || !views.length) return;
      if (pending) { requested ||= force; return; }
      const now = performance.now();
      if (!force && (failed || now - lastFrame < 50)) return;
      lastFrame = now;
      pending = true;
      failed = false;
      void Promise.allSettled(views.map((view) => capture(visual, view, level))).then((results) => {
        pending = false;
        if (disposed) return;
        const error = results.find((result, index) => result.status === 'rejected' && views[index].canvas.isConnected);
        if (error) {
          failed = true;
          reportError(`腕部相机画面读取失败：${error.reason.message}`);
        }
        if (requested) {
          requested = false;
          refresh();
        }
      });
    },
    dispose() { disposed = true; target.dispose(); },
  };
}
