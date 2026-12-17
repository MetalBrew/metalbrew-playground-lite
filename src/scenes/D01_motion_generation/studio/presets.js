import { locale, msg } from '../../../locales/index.js';
import { soundBlob } from './store.js';
import { packageVersion } from './package-format.js';

export function presetRow(example) {
  const metadata = { id: example.id, version: 1, get name() { return example.name; } };
  return { id: example.id, readonly: true, metadata, example };
}

export function createPresetLoader(scene, robot) {
  let worker;
  const pending = new Map();
  function dispose(error = new DOMException(msg.loading.changed, 'AbortError')) {
    worker?.terminate(); worker = undefined;
    for (const item of pending.values()) item.reject(error);
    pending.clear();
  }
  function load(action) {
    if (!action.example || action.positions) return Promise.resolve(action);
    const { id, example, metadata } = action;
    if (pending.has(id)) return pending.get(id).promise;
    if (!worker) {
      worker = new Worker(new URL('./preset-worker.js', import.meta.url), { type: 'module', name: locale });
      worker.onerror = event => dispose(new Error(event.message));
      worker.onmessage = ({ data }) => {
        const item = pending.get(data.id);
        pending.delete(data.id);
        if (data.error) item.reject(new Error(data.error));
        else item.resolve(data.result);
      };
    }
    const item = {};
    item.promise = new Promise((resolve, reject) => {
      Object.assign(item, { resolve, reject });
      worker.postMessage({ id, key: `scenes/${scene}/presets/${id}.zip`, width: robot.joint_names.length });
    }).then(({ speech, mix, ...result }) => {
      Object.assign(metadata, { robot: robot.id, modelVersion: robot.version, interfaceVersion: packageVersion,
        validation: result.report, speech, music: result.music?.meta, scripts: example.scripts, effects: example.effects });
      Object.assign(action, result, { sound: soundBlob(mix ?? result.audio) });
      return action;
    });
    pending.set(id, item);
    return item.promise;
  }
  return { load, dispose };
}
