import entries from 'virtual:xr-demos';

export const controllerResources = ['xr/pico4u-controller.glb', 'xr/emoji-cool.glb'];
export const demoFor = (scene) => entries[scene] || null;

export function loadDemo(scene, signal, progress = () => {}) {
  const entry = demoFor(scene);
  if (!entry) return Promise.reject(new Error('该场景暂无 XR 演示。'));
  if (signal.aborted) return Promise.reject(signal.reason);
  const worker = new Worker(new URL('./trajectory.js', import.meta.url), { type: 'module' });
  return new Promise((resolve, reject) => {
    const finish = (error, data) => {
      signal.removeEventListener('abort', abort);
      worker.terminate();
      if (error) reject(error); else resolve(data);
    };
    const abort = () => finish(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = (event) => finish(new Error(event.message));
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') progress(data);
      else if (data.type === 'error') finish(new Error(data.message));
      else finish(null, { ...data.recording, visualModel: entry.model });
    };
    worker.postMessage({ url: new URL(`${import.meta.env.BASE_URL}${entry.file}`, location.href).href, scene });
  });
}
