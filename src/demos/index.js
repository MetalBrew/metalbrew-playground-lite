import { validation } from './recording-format.js';
import { locale, msg } from '../locales/index.js';
import { projects } from '../workspace/store.js';
import { sceneEntry } from '../scenes/index.js';

export const controllerResources = ['xr/pico4u-controller.glb', 'xr/emoji-cool.glb'];
export function demoFor(scene) {
  const state = projects.get(scene);
  if (!state) return sceneEntry(scene)?.config.demo;
  const source = state.changes.has('playground.json')
    ? state.changes.get('playground.json')
    : state.base.get('playground.json');
  try {
    return JSON.parse(source).demo;
  } catch {
    return null;
  }
}

export function loadDemo({ info, bytes, hooks }, signal, progress = () => {}) {
  if (!bytes) return Promise.reject(new Error(msg.demo.missing));
  if (signal.aborted) return Promise.reject(signal.reason);
  const worker = new Worker(new URL('./decode-worker.js', import.meta.url), { type: 'module', name: locale });
  return new Promise((resolve, reject) => {
    const finish = (error, data) => {
      signal.removeEventListener('abort', abort);
      worker.terminate();
      if (error) reject(error);
      else resolve(data);
    };
    const abort = () => finish(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = (event) => finish(new Error(event.message));
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') progress(data);
      else if (data.type === 'error') finish(new Error(data.message));
      else if (data.recording.model !== info.model || data.recording.modelVersion !== info.modelVersion)
        finish(new Error(msg.demo.wrongModel));
      else {
        try {
          hooks?.validate?.(data.recording, validation);
          if (hooks)
            for (const frame of data.recording.frames) {
              hooks.validateFrame?.(frame, validation);
              hooks.prepareReplay?.(frame);
            }
          finish(null, data.recording);
        } catch (error) {
          finish(error);
        }
      }
    };
    worker.postMessage({ bytes, model: info.model });
  });
}
