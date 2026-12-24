import { modelFolder } from '../workspace/assets.js';
import { modelKey } from '../workspace/config.js';
import { coverPath } from '../../resources/workshop/archive.mjs';
import { t } from './common.js';

function frame(ctx, current) {
  const { camera, controls, renderer, renderFrame, invalidate } = ctx.stage;
  const saved = camera.clone();
  const source = renderer.domElement;
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 540;
  try {
    if (!current) {
      const { files } = ctx.project;
      const key = modelKey(JSON.parse(files.get('playground.json')));
      const { camera: pose } = JSON.parse(files.get(modelFolder(key) + 'camera.json'));
      camera.position.fromArray(pose.position);
      camera.lookAt(...pose.target);
    } else camera.lookAt(controls.target);
    camera.clearViewOffset();
    camera.zoom = 1;
    camera.aspect = canvas.width / canvas.height;
    camera.updateProjectionMatrix();
    renderFrame();
    canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    camera.copy(saved);
    invalidate();
  }
}

export async function captureCover(ctx, { current = false, file, origin = 'user', signal } = {}) {
  if (ctx.status().backend !== 'sim') throw Error('Requires SIM');
  let canvas;
  if (file) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
      throw Error(t('请选择 PNG、JPEG 或 WebP 图片。', 'Choose a PNG, JPEG or WebP image.'));
    const bitmap = await createImageBitmap(file);
    canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 540;
    const scale = Math.max(canvas.width / bitmap.width, canvas.height / bitmap.height);
    const w = bitmap.width * scale,
      h = bitmap.height * scale;
    canvas.getContext('2d').drawImage(bitmap, (960 - w) / 2, (540 - h) / 2, w, h);
    bitmap.close();
  } else canvas = frame(ctx, current);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.85));
  if (blob?.type !== 'image/webp' || blob.size > 300000)
    throw Error(t('封面生成失败，请尝试其他图片。', 'Could not create cover. Try another image.'));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  signal?.throwIfAborted();
  ctx.project.write(coverPath, bytes, origin);
  return bytes;
}
