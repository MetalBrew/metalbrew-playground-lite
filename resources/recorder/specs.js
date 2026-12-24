import { manifests } from '../../src/scenes/manifests.js';

const hooks = import.meta.glob('../../src/scenes/*/scripts/recording.js', { eager: true, import: 'default' });
export const recordingSpecs = new Map();
for (const [id, config] of manifests) {
  if (!config.teleop || !config.recording) continue;
  recordingSpecs.set(id, {
    models: [config.model],
    ...config.recording,
    ...hooks['../../src/scenes/' + id + '/scripts/recording.js'],
  });
}
