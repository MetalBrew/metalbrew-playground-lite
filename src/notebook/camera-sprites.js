import { labelEditor } from './placement.js';
import { BufferGeometry, Group, LineBasicMaterial, LineSegments, Vector3 } from 'three';
import { overlayLayer } from '../rendering/render-state.js';
import { cameraOrientation } from '../workspace/observation.js';
import { cameraResolution } from '../simulation/wrist-camera-mounts.js';
import { button, element } from '../ui/controls.js';
import { setPressed } from '../ui/choice-state.js';
import Camera from '@icon-park/svg/es/icons/Camera';
import { motion } from '../ui/lite-motion.js';

function frustum(stage) {
  const root = new Group(),
    frame = new Group();
  root.rotation.x = -Math.PI / 2;
  root.add(frame);
  const points = [
    [0, 0, 0],
    [-1, 1, -1],
    [1, 1, -1],
    [1, -1, -1],
    [-1, -1, -1],
    [-0.22, 1, -1],
    [0, 1.22, -1],
    [0.22, 1, -1],
  ].map((p) => new Vector3(...p));
  function geometry(indices) {
    const g = new BufferGeometry().setFromPoints(points);
    g.setIndex(indices);
    return g;
  }
  const style = { color: 0x18d5b0, transparent: true, depthWrite: false, toneMapped: false };
  const outline = new LineSegments(
    geometry([0, 1, 0, 2, 0, 3, 0, 4, 1, 2, 2, 3, 3, 4, 4, 1, 5, 6, 6, 7]),
    new LineBasicMaterial(style),
  );
  frame.add(outline);
  root.traverse((obj) => obj.layers.set(overlayLayer));
  root.visible = false;
  stage.scene.add(root);
  let target = 0,
    opacity = 0,
    raf;
  function draw() {
    frame.scale.setScalar(0.88 + 0.12 * opacity);
    outline.material.opacity = opacity * 0.95;
    root.visible = opacity > 0;
    stage.invalidate();
  }
  return {
    update({ position, target, fov }) {
      frame.position.fromArray(position);
      frame.quaternion.setFromRotationMatrix(cameraOrientation(position, target));
      const tangent = Math.tan((fov * Math.PI) / 360);
      const depth = Math.min(frame.position.distanceTo(new Vector3(...target)), 0.55, 0.36 / tangent);
      outline.scale.set(depth * tangent * cameraResolution[0] / cameraResolution[1], depth * tangent, depth);
      if (root.visible) stage.invalidate();
    },
    show(value) {
      if (target === Number(value)) return;
      target = Number(value);
      cancelAnimationFrame(raf);
      const start = performance.now(),
        from = opacity;
      function animate(now) {
        const t = motion.reduced() ? 1 : Math.min(1, Math.max(0, now - start) / 200);
        opacity = target + (from - target) * (1 - t) ** 3;
        draw();
        if (t < 1) raf = requestAnimationFrame(animate);
      }
      animate(start);
    },
    dispose() {
      cancelAnimationFrame(raf);
      root.removeFromParent();
      outline.geometry.dispose();
      outline.material.dispose();
      stage.invalidate();
    },
  };
}

export function cameraSprites(stage, windows, place) {
  const group = element('div', 'camera-sprites');
  document.querySelector('#scene-sprites').append(group);
  const items = new Map(),
    point = new Vector3();
  let draft,
    placing,
    cameras = [];
  function position() {
    const { clientWidth: w, clientHeight: h } = stage.renderer.domElement;
    stage.camera.updateMatrixWorld();
    for (const { root, node } of items.values()) {
      const [x, y, z] = node.position;
      point.set(x, z, -y).project(stage.camera);
      root.hidden =
        (placing && draft?.id === node.id) ||
        Math.max(Math.abs(point.z), Math.abs(point.x), Math.abs(point.y)) > 1;
      if (!root.hidden) {
        root.style.left = Math.round(((1 + point.x) * w) / 2) + 'px';
        root.style.top = Math.round(((1 - point.y) * h) / 2) + 'px';
      }
    }
  }
  function updateSelection() {
    for (const [id, { badge, root, cone }] of items) {
      const active = windows.selectedSource(id);
      setPressed(badge, active);
      cone.show(active || draft?.id === id || root.matches(':hover'));
    }
  }
  stage.controls.addEventListener('change', position);
  stage.camera.addEventListener('projectionchange', position);
  const observer = new ResizeObserver(position);
  observer.observe(stage.renderer.domElement);
  function sync() {
    const stale = new Set(items.keys());
    for (const node of cameras) {
      const { id, note } = node;
      if (!windows.showing(id) && !(placing && draft?.id === id)) continue;
      if (!items.has(id)) {
        const badge = button(note || id, Camera, () => windows.focusSource(id), element('span', ''));
        badge.className = 'scene-badge';
        badge.dataset.id = id;
        const root = element('div', 'camera-label');
        root.append(badge);
        labelEditor(root, () => place(items.get(id).node));
        root.onpointerenter = root.onpointerleave = updateSelection;
        group.append(root);
        items.set(id, { root, badge, cone: frustum(stage) });
      }
      const item = items.get(id);
      if (item.node !== node) {
        item.node = node;
        item.badge.lastChild.textContent = item.badge.title = note || id;
        item.badge.setAttribute('aria-label', item.badge.title);
      }
      const pose = draft?.id === id ? draft : node;
      if (item.pose !== pose) {
        item.pose = pose;
        item.cone.update(pose);
      }
      stale.delete(id);
    }
    for (const id of stale) {
      const { root, cone } = items.get(id);
      root.remove();
      cone.dispose();
      items.delete(id);
    }
    position();
    updateSelection();
  }
  return {
    setCameras(nodes) {
      cameras = nodes;
    },
    sync,
    preview(value, placement) {
      placing = placement;
      draft = value;
      sync();
    },
    dispose() {
      observer.disconnect();
      stage.controls.removeEventListener('change', position);
      stage.camera.removeEventListener('projectionchange', position);
      cameras = [];
      sync();
      group.remove();
    },
  };
}
