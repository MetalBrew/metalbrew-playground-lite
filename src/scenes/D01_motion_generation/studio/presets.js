import { locale, msg } from '../../../locales/index.js';
import { soundBlob } from './store.js';
import { packageVersion } from './package-format.js';

export function presetRow(example) {
  const metadata = { id: example.id, version: 1, get name() { return example.name; } };
  return { id: example.id, readonly: true, metadata, example };
}

// The original scores were authored in a shared Python session. Supply their
// inputs explicitly so run_file can reproduce them from the project directory.
function exampleScripts(example) {
  if (!example.scripts?.length) return;
  const prelude = `import json
from pathlib import Path
import numpy as np
from studio_motion import check_sync as measure_sync

music = json.loads(Path(__file__).with_name("music.json").read_text())

def check_sync(contacts):
    return measure_sync(motion, robot, contacts)

`;
  return example.scripts.map((code, i) => (i ? '' : prelude) + code);
}

export function createPresetLoader(scene, robot, runtime) {
  let worker, validations = Promise.resolve();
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
        if (!item) return;
        if (data.error) item.reject(new Error(data.error));
        else item.resolve(data.result);
      };
    }
    const item = {};
    item.promise = new Promise((resolve, reject) => {
      Object.assign(item, { resolve, reject });
      worker.postMessage({ id, key: `scenes/${scene}/presets/${id}.zip`, width: robot.joint_names.length });
    }).then(async ({ speech, mix, revalidate, ...result }) => {
      // A scene rebuild invalidates the cached trajectory, not the choreography.
      if (revalidate && runtime) {
        const task = validations.then(() => runtime.call('compile', { source: result.source }));
        validations = task.catch(() => {});
        const compiled = await task;
        if (!compiled.report.passed) throw Error(JSON.stringify(compiled.report.errors).slice(0, 400));
        Object.assign(result, compiled);
      } else if (revalidate) throw Error(msg.studio.mismatch);
      Object.assign(metadata, { robot: robot.id, modelVersion: robot.version, interfaceVersion: packageVersion,
        validation: result.report, speech, music: result.music?.meta, scripts: exampleScripts(example), effects: example.effects });
      Object.assign(action, result, { mix, sound: soundBlob(mix ?? result.audio) });
      return action;
    }).finally(() => pending.delete(id));
    pending.set(id, item);
    return item.promise;
  }
  return { load, dispose };
}
