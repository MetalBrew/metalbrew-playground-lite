import { motion } from '../ui/lite-motion.js';
import { msg } from '../locales/index.js';
import { Matrix4, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { createCameraOutput } from './camera-output.js';
import { emissionLayer } from './render-state.js';

const preview = [336, 224];


export function createWristCameraView(stage, reportError) {
  const { renderer, invalidate } = stage;
  const camera = new PerspectiveCamera(100, preview[0] / preview[1], 0.005, 100);
  camera.layers.enable(emissionLayer);
  const pipelines = new Map();
  const matrix = new Matrix4(),
    upright = new Matrix4();
  const localPosition = new Vector3(),
    localRotation = new Quaternion(),
    uprightRotation = new Quaternion();
  const forward = new Vector3(),
    lookAt = new Vector3(),
    worldUp = new Vector3(0, 1, 0);
  const buffers = new WeakMap();
  let lastFrame = -Infinity,
    lastRevision = -1,
    failed = false;
  let pending = false,
    refresh = false,
    disposed = false;
  let correction = 1,
    from = 1,
    to = 1,
    correctionTime = 0,
    lastCorrectionFrame = 0;

  function capture(visual, view) {
    const { mount, canvas } = view;
    const body = visual.added?.get(mount.body) ?? visual.bodies[mount.body];
    if (!body) throw new Error(msg.wrist.mount);
    const { position, quaternion, fov } = mount;
    localPosition.fromArray(position);
    localRotation.set(quaternion[1], quaternion[2], quaternion[3], quaternion[0]);
    matrix.makeRotationFromQuaternion(localRotation).setPosition(localPosition).premultiply(body.matrixWorld);
    matrix.decompose(camera.position, camera.quaternion, camera.scale);
    const amount = view.level ?? correction;
    if (amount) {
      forward.set(0, 0, -1).applyQuaternion(camera.quaternion);
      if (Math.abs(forward.dot(worldUp)) < 0.999) {
        lookAt.copy(camera.position).add(forward);
        uprightRotation.setFromRotationMatrix(upright.lookAt(camera.position, lookAt, worldUp));
        camera.quaternion.slerp(uprightRotation, Number(amount));
      }
    }
    camera.near = mount.near ?? 0.005;
    const [width, height] = mount.resolution ?? preview;
    if (!mount.fisheye) {
      camera.aspect = width / height;
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    const key = width * 65536 + height;
    let pipeline = pipelines.get(key);
    if (!pipeline) {
      pipeline = createCameraOutput(stage, camera, width, height);
      pipelines.set(key, pipeline);
    }
    const output = pipeline.render(mount.fisheye);
    let buffer = buffers.get(canvas);
    if (!buffer || canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d', { alpha: false });
      buffer = {
        context,
        image: context.createImageData(width, height),
        pixels: new Uint8Array(width * height * 4),
      };
      buffers.set(canvas, buffer);
    }
    const { context, image, pixels } = buffer;
    return renderer.readRenderTargetPixelsAsync(output, 0, 0, width, height, pixels).then(() => {
      if (disposed || view.canvas !== canvas || view.mount !== mount) return;
      const row = width * 4;
      for (let y = 0; y < height; y++)
        image.data.set(pixels.subarray((height - 1 - y) * row, (height - y) * row), y * row);
      context.putImageData(image, 0, 0);
      view.painted?.();
    });
  }

  return {
    update(visual, views, level, revision, force) {
      if (disposed) return;
      const now = performance.now();
      const target = Number(level);
      if (!views.length || motion.reduced()) {
        correction = from = to = target;
      } else if (to !== target) {
        from = correction;
        to = target;
        correctionTime = 0;
        lastCorrectionFrame = now - 12;
      }
      if (!views.length) {
        lastRevision = -1;
        refresh = false;
        return;
      }
      refresh ||= force;
      if (pending) return;
      const changing = correction !== to;
      if (!refresh && (failed || (!changing && (revision.scene === lastRevision || now - lastFrame < 50))))
        return;
      if (changing) {
        correctionTime += Math.min(45, now - lastCorrectionFrame);
        lastCorrectionFrame = now;
        const progress = Math.min(1, correctionTime / 180);
        correction = to + (from - to) * (1 - progress) ** 3;
      }
      const tasks = [];
      refresh = false;
      pending = true;
      lastFrame = now;
      lastRevision = revision.scene;
      try {
        stage.withCameraScene(() => {
          for (const view of views) tasks.push(capture(visual, view));
        });
      } catch (error) {
        tasks.push(Promise.reject(error));
      }
      void Promise.allSettled(tasks).then((results) => {
        pending = false;
        if (disposed) return;
        const failure = results.find(({ status }) => status === 'rejected');
        failed = Boolean(failure);
        if (failure) reportError(msg.wrist.capture(failure.reason.message));
        if (refresh || (correction !== to && !failed)) invalidate();
      });
    },
    dispose() {
      disposed = true;
      for (const pipeline of pipelines.values()) pipeline.dispose();
    },
  };
}
