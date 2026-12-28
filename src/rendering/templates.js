import { TextureSource } from 'three';
import { sameInputs } from '../workspace/reload.js';
import { cache } from '../sandbox/cache.js';

// Templates never enter a live scene. ImageBitmaps are immutable and kept alive
// by the template and its instances, so disposing one instance must not close them.
const templates = cache(128 * 1024 ** 2);
const sharedImages = new WeakSet();
export const sharedImage = (image) => sharedImages.has(image);

function instantiate(template) {
  const copies = new Map();
  function copy(source) {
    if (copies.has(source)) return copies.get(source);
    const result = source.clone();
    copies.set(source, result);
    if (source.isTexture) {
      const image = source.image;
      result.source = new TextureSource(
        ArrayBuffer.isView(image?.data) ? { ...image, data: image.data.slice() } : image,
      );
    } else if (source.isMaterial) {
      for (const [key, texture] of Object.entries(source))
        if (texture?.isTexture) result[key] = copy(texture);
    }
    return result;
  }
  const root = template.clone();
  root.traverse((object) => {
    if (object.geometry) object.geometry = copy(object.geometry);
    if (object.material)
      object.material = Array.isArray(object.material) ? object.material.map(copy) : copy(object.material);
  });
  return root;
}

export async function visualInstance(key, files, decode) {
  const old = templates.get(key);
  if (sameInputs(old?.files, files)) return instantiate(old.root);
  const root = await decode();
  const arrays = new Set(),
    images = new Set();
  root.traverse((node) => {
    const geometry = node.geometry;
    if (geometry) {
      for (const attr of Object.values(geometry.attributes)) arrays.add(attr.array.buffer);
      if (geometry.index) arrays.add(geometry.index.array.buffer);
    }
    for (const mat of [].concat(node.material ?? [])) {
      for (const texture of Object.values(mat))
        if (texture?.isTexture && texture.image) {
          images.add(texture.image);
          sharedImages.add(texture.image);
        }
    }
  });
  const size =
    [...arrays].reduce((n, a) => n + a.byteLength, 0) +
    [...images].reduce((n, i) => n + i.width * i.height * 4, 0) +
    [...files.values()].reduce((n, file) => n + (file.byteLength ?? 0), 0);
  templates.put(key, { files, root }, size);
  return instantiate(root);
}
