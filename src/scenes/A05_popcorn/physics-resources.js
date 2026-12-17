import { msg } from '../../locales/index.js';

export const grainResource = (modelId) => `scenes/${modelId}/grains.json`;

export default (modelId) => [{
  id: 'grains',
  label: msg.loading.particles,
  resources: ['jolt', grainResource(modelId)],
  retained: ['jolt'],
}];
