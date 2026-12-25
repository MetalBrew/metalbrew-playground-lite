import { manifests } from './manifests.js';
import { msg } from '../locales/index.js';
import manifest, { scenes } from 'virtual:scene-resources';

export { scenes };
// Capture extra room around the initial projection for sidebars and mobile sheets.
export const previewZoom = 0.25;
export const previewResource = (name, theme, id) => {
  const custom = `scenes/${id}/preview.webp`;
  const key = manifest[custom] && !scenes[id] ? custom : scenes[name].preview;
  const themed = theme === 'light' ? key?.replace(/\.webp$/, '-light.webp') : key;
  return manifest[themed] ? themed : key;
};
export const modelResources = (name) => scenes[name].resources;
export const resourceIdentity = (keys) => JSON.stringify(keys.map((key) => manifest[key].url).sort());
export const ikResources = ['physics/keyik.mjb', 'physics/keyik.json'];
export const keyikWeights = 'physics/keyik_hands.onnx';
export const runtimeResources = [
  'mujoco',
  'ort',
  'physics/daqp.mjs',
  'physics/daqp.wasm',
  ...ikResources,
  keyikWeights,
];
export function sceneAsset(id, name) {
  const publicFile = manifests.get(id)?.assets?.find((file) => file.split('/').at(-1) === name);
  const file = publicFile ?? 'scenes/' + id + '/' + name;
  if (!manifest[file]) throw Error('Missing asset ' + file);
  return manifest[file].url;
}
export const scenePhysicsFiles = (modelId) => [
  `scenes/${modelId}/physics.mjb`,
  `scenes/${modelId}/physics.json`,
];
export function scenePhysicsGroups(modelId, id = modelId) {
  const config = manifests.get(id);
  const resources = (config?.resources ?? []).map((file) => 'scenes/' + modelId + '/' + file);
  if (config?.engines?.includes('Jolt')) {
    return [
      {
        id: 'particles',
        label: msg.loading.particles,
        retained: ['jolt'],
        resources: ['jolt', ...resources],
      },
    ];
  }
  return resources.length ? [{ id: 'resources', label: msg.loading.workspace, retained: [], resources }] : [];
}
export const sceneResources = (modelId, id) => [
  ...runtimeResources,
  ...scenePhysicsFiles(modelId),
  ...scenePhysicsGroups(modelId, id).flatMap(({ resources }) => resources),
];
