import { msg } from '../locales/index.js';
import {
  AmbientLight,
  Box3,
  DirectionalLight,
  Group,
  Matrix4,
  OrthographicCamera,
  Quaternion,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';
import { disposeScene } from '../rendering/stage.js';
import { createPoseAxes } from '../rendering/pose-axes.js';
import { controllerResource, loadControllerModels } from './xr-models.js';

export async function createXRPreview(container, downloads) {
  const [body] = await loadControllerModels(downloads, [controllerResource]);
  if (!container.isConnected) {
    disposeScene(body.scene);
    return;
  }
  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.domElement.setAttribute('role', 'img');
  renderer.domElement.setAttribute('aria-label', msg.xr.preview);
  container.prepend(renderer.domElement);
  const scene = new Scene();
  scene.add(new AmbientLight(0xffffff, 2.2));
  const light = new DirectionalLight(0xffffff, 3.2);
  light.position.set(-3, -4, 6);
  scene.add(light);
  const camera = new OrthographicCamera(-0.32, 0.32, 0.46, -0.46, 0.01, 20);
  camera.up.set(0, 0, 1);
  camera.position.set(-4, -2.5, 3.2);
  camera.lookAt(0, 0, 0);
  const modelRotation = new Quaternion()
    .setFromRotationMatrix(new Matrix4().set(0, -1, 0, 0, 0, 0, 1, 0, -1, 0, 0, 0, 0, 0, 0, 1))
    .invert();
  const bounds = new Box3().setFromObject(body.scene);
  const center = bounds.getCenter(new Vector3()),
    size = bounds.getSize(new Vector3()).length();
  const extent = size * 0.76;
  const views = [0, 1].map((side) => {
    const root = new Group(),
      controller = new Group(),
      axes = createPoseAxes();
    const model = side ? body.scene : body.scene.clone(true);
    model.scale.set(side ? 1.15 : -1.15, 1.15, 1.15);
    model.position.copy(center).multiply(model.scale).negate();
    controller.add(model);
    axes.scale.setScalar(size * 0.5);
    root.add(controller, axes);
    scene.add(root);
    root.visible = false;
    controller.visible = false;
    const viewport = container.querySelector(`[data-xr-side="${side}"]`);
    return { root, controller, axes, viewport, position: viewport.querySelector('.xr-pose-position') };
  });
  let frame = 0,
    disposed = false,
    width = 0,
    height = 0;
  function render() {
    frame = 0;
    if (disposed || document.hidden) return;
    const box = container.getBoundingClientRect();
    if (!box.width || !box.height) return;
    if (width !== box.width || height !== box.height) {
      width = box.width;
      height = box.height;
      renderer.setSize(width, height, false);
    }
    renderer.setScissorTest(false);
    renderer.clear();
    renderer.setScissorTest(true);
    for (const view of views) {
      const rect = view.viewport.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      view.root.visible = true;
      const height = extent / Math.min(1, rect.width / rect.height);
      camera.left = (-height * rect.width) / rect.height;
      camera.right = -camera.left;
      camera.top = height;
      camera.bottom = -height;
      camera.updateProjectionMatrix();
      const x = rect.left - box.left,
        y = box.bottom - rect.bottom;
      renderer.setViewport(x, y, rect.width, rect.height);
      renderer.setScissor(x, y, rect.width, rect.height);
      renderer.render(scene, camera);
      view.root.visible = false;
    }
  }
  function invalidate() {
    if (!disposed && !frame) frame = requestAnimationFrame(render);
  }
  const resize = new ResizeObserver(invalidate);
  resize.observe(container);
  document.addEventListener('visibilitychange', invalidate);
  return {
    input(side, pose, enabled, tracked, rawPosition) {
      const view = views[side];
      view.controller.visible = tracked;
      if (tracked) {
        view.controller.quaternion.setFromRotationMatrix(pose).multiply(modelRotation);
      }
      const coordinates = tracked
        ? Array.from(rawPosition, (value, i) => `${'XYZ'[i]} ${Math.round(value * 100)}`).join(' · ') + ' cm'
        : '';
      if (view.position.textContent !== coordinates) view.position.textContent = coordinates;
      view.viewport.dataset.enabled = String(enabled);
      view.viewport.dataset.tracked = String(tracked);
      invalidate();
    },
    actual(side, pose) {
      const view = views[side];
      view.axes.quaternion.setFromRotationMatrix(pose);
      invalidate();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
      document.removeEventListener('visibilitychange', invalidate);
      disposeScene(scene);
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
