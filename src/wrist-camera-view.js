import { Matrix4, PerspectiveCamera, Quaternion, Vector2, Vector3, Vector4 } from 'three';
import { createAmbientOcclusion } from './ambient-occlusion.js';
import { emissionLayer } from './render-state.js';
import { currentTheme } from './theme.js';

const width = 336, height = 224;

export function createWristCameraView({ renderer, scene, invalidate }, reportError) {
  const camera = new PerspectiveCamera(100, width / height, .005, 100);
  camera.layers.enable(emissionLayer);
  const occlusion = createAmbientOcclusion(renderer, scene, camera);
  const matrix = new Matrix4(), upright = new Matrix4();
  const localPosition = new Vector3(), localRotation = new Quaternion(), uprightRotation = new Quaternion();
  const forward = new Vector3(), lookAt = new Vector3(), worldUp = new Vector3(0, 1, 0);
  const size = new Vector2(), viewport = new Vector4(), scissor = new Vector4();
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let lastFrame = -Infinity, lastTheme, failed = false, cameraRevision = 0;
  let correction = 1, from = 1, to = 1, correctionTime = 0, lastCorrectionFrame = 0;

  function capture(visual, { mount, canvas }, revision, w, h) {
    const body = visual.bodies[mount.body];
    if (!body) throw new Error('找不到腕部相机的安装体');
    const { position, quaternion, fov } = mount;
    localPosition.fromArray(position);
    localRotation.set(quaternion[1], quaternion[2], quaternion[3], quaternion[0]);
    matrix.makeRotationFromQuaternion(localRotation).setPosition(localPosition).premultiply(body.matrixWorld);
    matrix.decompose(camera.position, camera.quaternion, camera.scale);
    if (correction) {
      forward.set(0, 0, -1).applyQuaternion(camera.quaternion);
      if (Math.abs(forward.dot(worldUp)) < .999) {
        lookAt.copy(camera.position).add(forward);
        uprightRotation.setFromRotationMatrix(upright.lookAt(camera.position, lookAt, worldUp));
        camera.quaternion.slerp(uprightRotation, correction);
      }
    }
    camera.fov = fov;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    occlusion.render({ scene: revision.scene, camera: ++cameraRevision, overlays: revision.overlays }, visual.scene);

    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    canvas.getContext('2d').drawImage(renderer.domElement, 0, size.y - h, w, h, 0, 0, w, h);
  }

  return {
    update(visual, views, level, revision, force) {
      const now = performance.now(), theme = currentTheme();
      const target = Number(level);
      if (!views.length || reduceMotion.matches) {
        correction = from = to = target;
      } else if (to !== target) {
        from = correction;
        to = target;
        correctionTime = 0;
        lastCorrectionFrame = now - 12;
      }
      if (!views.length) return;
      const changing = correction !== to;
      if (!force && theme === lastTheme && (failed || (!changing && now - lastFrame < 50))) return;
      if (changing) {
        correctionTime += Math.min(45, now - lastCorrectionFrame);
        lastCorrectionFrame = now;
        const progress = Math.min(1, correctionTime / 180);
        correction = to + (from - to) * (1 - progress) ** 3;
      }
      renderer.getDrawingBufferSize(size);
      const w = Math.min(width, size.x, Math.floor(size.y * width / height)), h = Math.floor(w * height / width);
      if (h < 1) return;
      const ratio = renderer.getPixelRatio(), scissorTest = renderer.getScissorTest();
      renderer.getViewport(viewport);
      renderer.getScissor(scissor);
      try {
        renderer.setViewport(0, 0, w / ratio, h / ratio);
        renderer.setScissor(0, 0, w / ratio, h / ratio);
        renderer.setScissorTest(true);
        occlusion.resize(w, h);
        occlusion.setTheme(theme);
        for (const view of views) capture(visual, view, revision, w, h);
        failed = false;
      } catch (error) {
        failed = true;
        reportError(`腕部相机画面读取失败：${error.message}`);
      } finally {
        renderer.setViewport(viewport);
        renderer.setScissor(scissor);
        renderer.setScissorTest(scissorTest);
        lastFrame = now;
        lastTheme = theme;
        if (correction !== to && !failed) invalidate();
      }
    },
    dispose() { occlusion.dispose(); },
  };
}
