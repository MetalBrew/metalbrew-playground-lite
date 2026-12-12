self.onmessage = async ({ data: { id, file } }) => {
  let bitmap;
  try {
    if (!file.type.startsWith('image/')) throw new Error('请选择图片文件');
    if (file.size > 20 * 1024 * 1024) throw new Error('请选择小于 20 MB 的图片');
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
    const context = canvas.getContext('2d');
    context.fillStyle = '#edf2ee';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    let blob;
    for (const quality of [0.72, 0.56, 0.4, 0.25]) {
      blob = await canvas.convertToBlob({ type: 'image/webp', quality });
      if (blob.type !== 'image/webp') throw new Error('此浏览器暂不支持 WebP 转换，请换用新版浏览器');
      if (blob.size <= 700 * 1024) break;
    }
    if (blob.size > 700 * 1024) throw new Error('图片过于复杂，请缩小后重新上传');
    self.postMessage({ id, blob });
  } catch (error) { self.postMessage({ id, error: error.message || '图片转换失败' }); }
  finally { bitmap?.close(); }
};
