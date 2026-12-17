import { Matrix4, Vector3 } from 'three';
import { createStage, loadModel } from '../../src/rendering/stage.js';
import { Downloads, scenes } from '../../src/scenes/resources.js';
import { catalog, galleryModel, loadScene, sceneEntry } from '../../src/scenes/index.js';

const galleryCameras = {
  worktable: { position: [1.96, 1.72, 0], target: [0.49, 1.01, 0], fov: 33 },
  worktableOblique: { position: [1.5, 1.84, 1.35], target: [0.4, 0.98, 0], fov: 33 },
  worktableOperator: { position: [-0.38, 1.67, 0.69], target: [0.47, 0.92, -0.02], fov: 39 },
  worktableSide: { position: [0.2, 1.69, 1.17], target: [0.3, 0.95, -0.06], fov: 33 },
  worktableFront: { position: [-0.58, 1.82, 0.48], target: [0.40, 1.06, -0.015], fov: 39 },
  wideWorkstation: { position: [-1.85, 2.79, 1.12], target: [0.43, 0.65, 0.16], fov: 39 },
  articulated: { frameArticulation: true, fov: 33 },
  simulation: { fov: 28, fill: 0.72 },
};
const galleryScenes = new Map();
for (const group of catalog) {
  for (const entry of group.items) {
    if (entry.notebook?.mode === 'python') continue;
    const name = galleryModel(entry);
    const preset = entry.galleryCamera || group.galleryCamera;
    if (!galleryScenes.has(name) || preset) galleryScenes.set(name, galleryCameras[preset]);
  }
}
window.galleryTargets = () => [...galleryScenes.keys()];

const stage = createStage(document.querySelector('canvas'));
const defaultFov = stage.camera.fov;
const downloads = new Downloads(() => {});
const worker = new Worker(new URL('../../src/simulation/worker.js', import.meta.url), { type: 'module' });

function frameGalleryModel(model, { frameArticulation, fill = 0.83 } = {}) {
  const { camera, controls } = stage;
  camera.updateMatrixWorld();
  const vertical = Math.tan(camera.fov * Math.PI / 360) * fill;
  const horizontal = vertical * camera.aspect;
  const point = new Vector3();
  const transform = new Matrix4(), view = new Matrix4();
  let right = -Infinity, left = -Infinity, top = -Infinity, bottom = -Infinity;
  model.traverseVisible((mesh) => {
    if (!mesh.isMesh || frameArticulation && mesh.parent.userData.mujoco_body === 0) return;
    const vertices = mesh.geometry.attributes.position;
    for (let i = 0; i < (mesh.isInstancedMesh ? mesh.count : 1); i++) {
      view.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
      if (mesh.isInstancedMesh) view.multiply(mesh.getMatrixAt(i, transform));
      for (let vertex = 0; vertex < vertices.count; vertex++) {
        point.fromBufferAttribute(vertices, vertex).applyMatrix4(view);
        right = Math.max(right, point.z + point.x / horizontal);
        left = Math.max(left, point.z - point.x / horizontal);
        top = Math.max(top, point.z + point.y / vertical);
        bottom = Math.max(bottom, point.z - point.y / vertical);
      }
    }
  });
  if (!Number.isFinite(right)) return;
  const distance = Math.max(right + left, top + bottom) / 2;
  const position = point.set((right - left) * horizontal / 2, (top - bottom) * vertical / 2, distance).applyMatrix4(camera.matrixWorld);
  const target = position.clone().add(controls.target).sub(camera.position);
  stage.setCamera({ position: position.toArray(), target: target.toArray() });
}

let visual, generation = 0;
window.captureScene = async (name, theme, gallery = false) => {
  window.dispatchEvent(new StorageEvent('storage', { key: 'metalbrew-theme', newValue: theme }));
  stage.setModel(null);
  visual?.dispose();
  const galleryCamera = gallery ? galleryScenes.get(name) : null;
  stage.camera.fov = galleryCamera?.fov ?? defaultFov;
  stage.camera.updateProjectionMatrix();
  stage.setCamera(galleryCamera?.position ? galleryCamera : scenes[name].camera);
  const id = ++generation;
  const entry = sceneEntry(name);
  const physical = name.startsWith('shared/') || entry?.studio || entry?.simulationDemo ? Promise.resolve(null) : new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => {
      if (data.id !== id) return;
      if (data.type === 'loaded') resolve(data);
      if (data.type === 'error') reject(new Error(data.message));
    };
    worker.onerror = (event) => reject(new Error(event.message));
    worker.postMessage({ type: 'load', id, name });
  });
  const [model, snapshot] = await Promise.all([loadModel(name, downloads), physical]);
  visual = model;
  if (snapshot) visual.update(snapshot);
  if (entry?.simulationDemo) {
    const { prepareDynamics } = await loadScene(name);
    const simulation = await prepareDynamics(downloads, name, visual);
    try { await simulation.seek(scenes[name].previewTime ?? 0); }
    finally { simulation.dispose(); }
  }
  const capture = () => {
    stage.renderer.shadowMap.needsUpdate = true;
    stage.renderFrame();
    return stage.renderer.domElement.toDataURL('image/png');
  };
  const background = gallery ? null : capture();
  stage.setModel(visual.scene, { frameCamera: false });
  if (gallery && !galleryCamera?.position) frameGalleryModel(visual.scene, galleryCamera);
  const full = capture();
  return gallery ? { full } : { background, full };
};
