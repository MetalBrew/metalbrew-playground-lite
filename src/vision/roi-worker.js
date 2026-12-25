import { roiTracker } from './roi-tracker.js';

let update;
self.onmessage = async ({ data }) => {
  try {
    update ??= roiTracker(data.box, data.threshold);
    self.postMessage({ value: await update(data.frame) });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
