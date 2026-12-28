import { motion } from '../ui/lite-motion.js';
import { msg } from '../locales/index.js';
import { Matrix4, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { createCameraOutput } from './camera-output.js';
import { emissionLayer } from './render-state.js';
import { cameraPeriod, cameraResolution } from '../simulation/wrist-camera-mounts.js';

export function createWristCameraView(stage, reportError) {
  const { renderer, invalidate } = stage;
  const [width, height] = cameraResolution;
  const camera = new PerspectiveCamera(100, width / height, 0.005, 100);
  camera.layers.enable(emissionLayer);
  const pipeline = createCameraOutput(stage, camera, width, height);
  const matrix = new Matrix4(),
    upright = new Matrix4();
  const localPosition = new Vector3(),
    localRotation = new Quaternion(),
    uprightRotation = new Quaternion();
  const forward = new Vector3(),
    lookAt = new Vector3(),
    worldUp = new Vector3(0, 1, 0);
  const buffers = new WeakMap();
  const slots = [0, 1];
  let nextFrame = 0,
    lastRevision = -1,
    failed = false;
  let refresh = false,
    disposed = false;
  let correction = 1,
    from = 1,
    to = 1,
    correctionTime = 0,
    lastCorrectionFrame = 0;

  function capture(visual, view, slot, time) {
    const { mount, canvas } = view;
    if (mount.matrix) mount.matrix.decompose(camera.position, camera.quaternion, camera.scale);
    else {
      const body = visual.added?.get(mount.body) ?? visual.bodies[mount.body];
      if (!body) throw new Error(msg.wrist.mount);
      const { position, quaternion } = mount;
      localPosition.fromArray(position);
      localRotation.set(quaternion[1], quaternion[2], quaternion[3], quaternion[0]);
      matrix
        .makeRotationFromQuaternion(localRotation)
        .setPosition(localPosition)
        .premultiply(body.matrixWorld);
      matrix.decompose(camera.position, camera.quaternion, camera.scale);
    }
    const amount = mount.matrix ? 0 : (view.level ?? correction);
    if (amount) {
      forward.set(0, 0, -1).applyQuaternion(camera.quaternion);
      if (Math.abs(forward.dot(worldUp)) < 0.999) {
        lookAt.copy(camera.position).add(forward);
        uprightRotation.setFromRotationMatrix(upright.lookAt(camera.position, lookAt, worldUp));
        camera.quaternion.slerp(uprightRotation, Number(amount));
      }
    }
    camera.near = mount.near ?? 0.005;
    if (!mount.fisheye) {
      camera.fov = mount.fov;
      camera.updateProjectionMatrix();
    }
    const remote = stage.viewport;
    let buffer = buffers.get(canvas);
    if (!buffer || canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d', { alpha: false });
      buffer = {
        context,
        image: context.createImageData(width, height),
        pixels: [],
        time: -Infinity,
      };
      buffers.set(canvas, buffer);
    }
    const { context, image } = buffer;
    const pixels = (buffer.pixels[slot] ??= new Uint8Array(image.data.length));
    const read = remote
      ? remote
          .call('wrist', {
            position: camera.position.toArray(),
            quaternion: camera.quaternion.toArray(),
            near: camera.near,
            fov: camera.fov,
            fisheye: mount.fisheye,
          })
          .then((bytes) => pixels.set(bytes))
      : renderer.readRenderTargetPixelsAsync(
          pipeline.render(mount.fisheye, true),
          0,
          0,
          width,
          height,
          pixels,
        );
    return read.then(() => {
      if (remote !== stage.viewport) return;
      if (disposed || view.canvas !== canvas || view.mount !== mount || buffer.time > time) return;
      buffer.time = time;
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
      stage.setPreviewing(views.length > 0);
      visual.setPreviewing(views.length > 0);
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
      if (!slots.length) return;
      const changing = correction !== to;
      if (!refresh && (failed || (!changing && revision.scene === lastRevision))) return;
      if (!refresh && now < nextFrame) {
        invalidate();
        return;
      }
      if (changing) {
        correctionTime += Math.min(45, now - lastCorrectionFrame);
        lastCorrectionFrame = now;
        const progress = Math.min(1, correctionTime / 180);
        correction = to + (from - to) * (1 - progress) ** 3;
      }
      const tasks = [];
      nextFrame = refresh ? now + cameraPeriod : Math.max(now, nextFrame + cameraPeriod);
      refresh = false;
      const slot = slots.pop();
      lastRevision = revision.scene;
      try {
        stage.withCameraScene(() => {
          for (const view of views) tasks.push(capture(visual, view, slot, now));
        });
      } catch (error) {
        tasks.push(Promise.reject(error));
      }
      void Promise.allSettled(tasks).then((results) => {
        slots.push(slot);
        if (disposed) return;
        const failure = results.find(({ status }) => status === 'rejected');
        failed = Boolean(failure);
        if (failure) reportError(msg.wrist.capture(failure.reason.message));
        if (refresh || (!failed && (correction !== to || revision.scene !== lastRevision))) invalidate();
      });
    },
    dispose() {
      disposed = true;
      pipeline.dispose();
    },
  };
}
