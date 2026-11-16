import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { disposeScene } from './scene.js';
import { controllerResources } from './demos.js';

export const controllerResource = controllerResources[0];

export async function loadControllerModels(downloads, keys = controllerResources) {
  const bytes = await downloads.load(keys);
  try {
    const loader = new GLTFLoader();
    return await Promise.all(bytes.map((value) => loader.parseAsync(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength), '')));
  } finally { downloads.release(keys); }
}

export async function loadControllers(downloads) {
  const [body, emoji] = await loadControllerModels(downloads);
  return { body, emoji, dispose() { disposeScene(body.scene); disposeScene(emoji.scene); } };
}
