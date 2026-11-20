import { createStage, loadModel } from '../src/scene.js';
import { Downloads, scenes } from '../src/runtime.js';
import { sceneEntry } from '../src/scenes/index.js';

const stage = createStage(document.querySelector('canvas'));
const downloads = new Downloads(() => {});
const worker = new Worker(new URL('../src/physics-worker.js', import.meta.url), { type: 'module' });
let visual, generation = 0;
window.captureScene = async (name, theme) => {
  window.dispatchEvent(new StorageEvent('storage', { key: 'metalbrew-theme', newValue: theme }));
  stage.setModel(null);
  visual?.dispose();
  stage.setCamera(scenes[name].camera);
  const id = ++generation;
  const physical = name.startsWith('shared_') || sceneEntry(name)?.studio ? Promise.resolve(null) : new Promise((resolve, reject) => {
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
  const capture = () => {
    stage.renderer.shadowMap.needsUpdate = true;
    stage.renderFrame();
    return stage.renderer.domElement.toDataURL('image/png');
  };
  const background = capture();
  stage.setModel(visual.scene, { frameCamera: false });
  return { background, full: capture() };
};
