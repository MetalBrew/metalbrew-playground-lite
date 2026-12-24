import { motion } from '../ui/lite-motion.js';
import { msg } from '../locales/index.js';
import {
  HalfFloatType,
  Matrix4,
  PerspectiveCamera,
  Quaternion,
  UnsignedByteType,
  Vector3,
  WebGLRenderTarget,
} from 'three';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { createAmbientOcclusion, emissionLayer } from './render-state.js';
import { performanceMode } from '../ui/performance-mode.js';
import { currentTheme } from '../ui/theme.js';

const width = 336,
  height = 224;

export function createWristCameraView({ renderer, scene, invalidate }, reportError) {
  const camera = new PerspectiveCamera(100, width / height, 0.005, 100);
  camera.layers.enable(emissionLayer);
  let occlusion;
  const matrix = new Matrix4(),
    upright = new Matrix4();
  const localPosition = new Vector3(),
    localRotation = new Quaternion(),
    uprightRotation = new Quaternion();
  const forward = new Vector3(),
    lookAt = new Vector3(),
    worldUp = new Vector3(0, 1, 0);
  const type = renderer.extensions.has('EXT_color_buffer_float') ? HalfFloatType : UnsignedByteType;
  const color = new WebGLRenderTarget(width, height, { type });
  const output = new WebGLRenderTarget(width, height, { depthBuffer: false });
  const outputPass = new OutputPass();
  const buffers = new WeakMap();
  let lastFrame = -Infinity,
    lastTheme,
    lastRevision = -1,
    failed = false,
    cameraRevision = 0;
  let pending = false,
    refresh = false,
    disposed = false;
  let correction = 1,
    from = 1,
    to = 1,
    correctionTime = 0,
    lastCorrectionFrame = 0;

  function capture(visual, view, revision) {
    const { mount, canvas } = view;
    const body = visual.added?.get(mount.body) ?? visual.bodies[mount.body];
    if (!body) throw new Error(msg.wrist.mount);
    const { position, quaternion, fov } = mount;
    localPosition.fromArray(position);
    localRotation.set(quaternion[1], quaternion[2], quaternion[3], quaternion[0]);
    matrix.makeRotationFromQuaternion(localRotation).setPosition(localPosition).premultiply(body.matrixWorld);
    matrix.decompose(camera.position, camera.quaternion, camera.scale);
    if (correction) {
      forward.set(0, 0, -1).applyQuaternion(camera.quaternion);
      if (Math.abs(forward.dot(worldUp)) < 0.999) {
        lookAt.copy(camera.position).add(forward);
        uprightRotation.setFromRotationMatrix(upright.lookAt(camera.position, lookAt, worldUp));
        camera.quaternion.slerp(uprightRotation, correction);
      }
    }
    camera.near = mount.near ?? 0.005;
    camera.fov = fov;
    camera.updateProjectionMatrix();
    renderer.setRenderTarget(color);
    if (occlusion)
      occlusion.render({ scene: revision.scene, camera: ++cameraRevision, overlays: revision.overlays });
    else renderer.render(scene, camera);
    outputPass.render(renderer, output, color);
    let buffer = buffers.get(canvas);
    if (!buffer) {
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
    });
  }

  return {
    update(visual, views, level, revision, force) {
      if (disposed) return;
      const now = performance.now(),
        theme = currentTheme();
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
      if (
        !refresh &&
        theme === lastTheme &&
        (failed || (!changing && (revision.scene === lastRevision || now - lastFrame < 50)))
      )
        return;
      if (changing) {
        correctionTime += Math.min(45, now - lastCorrectionFrame);
        lastCorrectionFrame = now;
        const progress = Math.min(1, correctionTime / 180);
        correction = to + (from - to) * (1 - progress) ** 3;
      }
      const previousTarget = renderer.getRenderTarget();
      const tasks = [];
      refresh = false;
      pending = true;
      lastFrame = now;
      lastTheme = theme;
      lastRevision = revision.scene;
      try {
        if (performanceMode) {
          occlusion?.dispose();
          occlusion = null;
        } else occlusion ??= createAmbientOcclusion(renderer, scene, camera);
        occlusion?.resize(width, height);
        occlusion?.setTheme(theme);
        for (const view of views) tasks.push(capture(visual, view, revision));
      } catch (error) {
        tasks.push(Promise.reject(error));
      } finally {
        renderer.setRenderTarget(previousTarget);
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
      color.dispose();
      output.dispose();
      outputPass.dispose();
      occlusion?.dispose();
    },
  };
}
