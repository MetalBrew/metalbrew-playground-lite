import { Downloads } from '../scenes/downloads.js';
import { initMujoco, loadModels } from '../simulation/engine.js';

self.onmessage = async ({ data }) => {
  try {
    const mj = await initMujoco(new Downloads(() => {}));
    const [model] = loadModels(mj, data.model, 'Invalid MJCF');
    const bodies = data.inspect
      ? Array.from({ length: model.nbody }, (_, id) => ({
          id,
          name: mj.mj_id2name(model, 1, id),
          position: [0, 0, 0],
          quaternion: [1, 0, 0, 0],
        }))
      : [];
    model.delete();
    self.postMessage({ bodies });
  } catch (error) {
    self.postMessage({ error: error.message || 'Invalid MJCF' });
  }
};
