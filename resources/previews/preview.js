import { Matrix4, Vector3 } from 'three';
import { createStage } from '../../src/rendering/stage.js';
import { setHolidayDecorations } from '../../src/ui/theme.js';
import { Downloads } from '../../src/scenes/downloads.js';
import { createNotebookRuntime } from '../../src/notebook/runtime.js';
import { renderEnvironment } from '../../src/notebook/environment-view.js';
import { projectEnvironment } from '../../src/workspace/config.js';
import { loadProject, projectFor, visualInputs } from '../../src/workspace/bundle.js';
import { loadSceneModule, scriptSources } from '../../src/workspace/modules.js';
import { scenes, previewZoom, sceneAsset } from '../../src/scenes/resources.js';
import { catalog, sceneEntry } from '../../src/scenes/index.js';

const galleryCameras = {
  worktable: { position: [1.96, 1.72, 0], target: [0.49, 1.01, 0], fov: 33 },
  worktableOblique: { position: [1.5, 1.84, 1.35], target: [0.4, 0.98, 0], fov: 33 },
  worktableOperator: { position: [-0.38, 1.67, 0.69], target: [0.47, 0.92, -0.02], fov: 39 },
  worktableSide: { position: [0.2, 1.69, 1.17], target: [0.3, 0.95, -0.06], fov: 33 },
  worktableFront: { position: [-0.58, 1.82, 0.48], target: [0.4, 1.06, -0.015], fov: 39 },
  wideWorkstation: { position: [-1.85, 2.79, 1.12], target: [0.43, 0.65, 0.16], fov: 39 },
  articulated: { frameArticulation: true, fov: 33 },
  simulation: { fov: 28, fill: 0.72 },
};
const galleryScenes = new Map();
const workspaces = new Map();
for (const group of catalog) {
  for (const entry of group.items) {
    const name = entry.workspace && (entry.config.camera || entry.config.robots) ? entry.id : entry.preview;
    if (entry.workspace) {
      if (!workspaces.has(name)) workspaces.set(name, entry);
    }
    const preset = entry.galleryCamera || group.galleryCamera;
    if (!galleryScenes.has(name) || preset) galleryScenes.set(name, galleryCameras[preset]);
  }
}
window.previewTargets = (gallery) =>
  gallery
    ? [...galleryScenes.keys()]
    : [...new Set([...Object.keys(scenes).filter((key) => scenes[key].preview), ...workspaces.keys()])];

setHolidayDecorations(false);
const stage = createStage(document.querySelector('canvas'));
const defaultFov = stage.camera.fov;
const downloads = new Downloads(() => {});

function frameGalleryModel(model, { frameArticulation, fill = 0.83 } = {}) {
  const { camera, controls } = stage;
  camera.updateMatrixWorld();
  const vertical = Math.tan((camera.fov * Math.PI) / 360) * fill;
  const horizontal = vertical * camera.aspect;
  const point = new Vector3();
  const transform = new Matrix4(),
    view = new Matrix4();
  let right = -Infinity,
    left = -Infinity,
    top = -Infinity,
    bottom = -Infinity;
  model.traverseVisible((mesh) => {
    if (!mesh.isMesh || (frameArticulation && mesh.parent.userData.mujoco_body === 0)) return;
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
  const position = point
    .set(((right - left) * horizontal) / 2, ((top - bottom) * vertical) / 2, distance)
    .applyMatrix4(camera.matrixWorld);
  const target = position.clone().add(controls.target).sub(camera.position);
  stage.setCamera({ position: position.toArray(), target: target.toArray() });
}

async function workspaceModel(entry, gallery) {
  const project = await projectFor(entry);
  const page = await loadProject(entry, undefined, { current: project });
  const runtime = createNotebookRuntime({ ...projectEnvironment(page.entry.config), physics: page.physics });
  try {
    const key = page.entry.preview;
    let advance, failed;
    const state = new Promise((resolve, reject) => {
      let world;
      runtime.connect(
        1,
        {
          error: (error) => (failed ?? reject)(error),
          message(data) {
            if (data.type === 'loaded') world = data;
            if (data.type === 'snapshot') {
              if (advance) advance(data);
              else resolve({ ...world, frame: data });
            }
            if (data.type === 'error') (failed ?? reject)(Error(data.message));
          },
        },
        project.files,
      );
    });
    const [source, { meta, render, frame }] = await Promise.all([visualInputs(page, downloads), state]);
    if (source.visualFiles)
      source.extension = await loadSceneModule(scriptSources(entry.id), 'visual', (file) => sceneAsset(entry.id, file));
    const model = await stage.loadModel(key, downloads, undefined, source, entry.id);
    await model.prepareRobots(page.physics.robots);
    model.applyLayout(meta);
    const environment = renderEnvironment(model, render);
    function display(snapshot) {
      model.update(snapshot, false, meta.visualBodies);
      environment.update(snapshot.poses);
    }
    display(frame);
    if (gallery && entry.galleryTime)
      await new Promise((resolve, reject) => {
        failed = reject;
        advance = (snapshot) => {
          try {
            display(snapshot);
            if (snapshot.status.time >= entry.galleryTime) resolve();
          } catch (error) {
            reject(error);
          }
        };
        if (entry.galleryCommand) runtime.send('control', { message: { type: entry.galleryCommand } });
        runtime.send('activate');
      });
    return {
      scene: model.scene,
      camera: page.camera.camera,
      dispose() {
        environment.dispose();
        model.dispose();
        page.disposeModules();
      },
    };
  } finally {
    runtime.dispose();
  }
}

let visual, current;
window.captureScene = async (name, theme, gallery = false) => {
  window.dispatchEvent(new StorageEvent('storage', { key: 'metalbrew-theme', newValue: theme }));
  const entry = sceneEntry(name.split('/')[0]);
  if (current !== name) {
    stage.setModel(null);
    visual?.dispose();
    visual = workspaces.has(name)
      ? await workspaceModel(workspaces.get(name), gallery)
      : await stage.loadModel(name, downloads);
    stage.setModel(visual.scene, { frameCamera: false, studio: !!entry?.studio });
    current = name;
  }
  const preset = gallery && galleryScenes.get(name);
  stage.camera.fov = preset?.fov ?? defaultFov;
  stage.camera.zoom = gallery ? 1 : previewZoom;
  stage.camera.updateProjectionMatrix();
  stage.setCamera(preset?.position ? preset : (visual.camera ?? scenes[name].camera));
  if (gallery && entry?.galleryCamera !== 'scene' && !preset?.position) frameGalleryModel(visual.scene, preset);
  stage.renderFrame();
  return stage.renderer.domElement.toDataURL('image/png');
};
