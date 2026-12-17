import { locale, msg } from '../locales/index.js';
import entries from 'virtual:xr-demos';

export const controllerResources = ['xr/pico4u-controller.glb', 'xr/emoji-cool.glb'];
export const demoFor = (scene) => entries[scene] || null;

export function loadDemo(scene, signal, progress = () => {}) {
  const entry = demoFor(scene);
  if (!entry) return Promise.reject(new Error(msg.demo.missing));
  if (signal.aborted) return Promise.reject(signal.reason);
  const worker = new Worker(new URL('./trajectory.js', import.meta.url), { type: 'module', name: locale });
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
      else if (data.recording.model !== entry.model) finish(new Error(msg.demo.wrongModel));
      else finish(null, data.recording);
    };
    worker.postMessage({ url: new URL(`${import.meta.env.BASE_URL}${entry.file}`, location.href).href, scene });
  });
}
