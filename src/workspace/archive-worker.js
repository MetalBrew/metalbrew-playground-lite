import { Downloads } from '../scenes/downloads.js';
import { initMujoco, loadModels } from '../simulation/engine.js';

self.onmessage = async ({ data }) => {
  try {
    const mj = await initMujoco(new Downloads(() => {}));
    const bodies = [];
    for (const source of data.models) {
      const [model] = loadModels(mj, source, 'Invalid MJCF');
      if (data.inspect)
        bodies.push(
          Array.from({ length: model.nbody }, (_, id) => ({
            id,
            name: mj.mj_id2name(model, 1, id),
            position: [0, 0, 0],
            quaternion: [1, 0, 0, 0],
          })),
        );
      model.delete();
    }
    self.postMessage({ bodies });
  } catch (error) {
    self.postMessage({ error: error.message || 'Invalid MJCF' });
  }
};
