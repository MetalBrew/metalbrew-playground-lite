import { msg } from '../locales/index.js';

export function remoteCameraMounts({ connection, info }, toast) {
  return ['left_wrist', 'right_wrist', 'global'].map(channel => {
    const name = 'observation.images.' + channel;
    if (!Object.hasOwn(info.cameras, name)) return null;

    function stream(canvas) {
      const context = canvas.getContext('2d');
      let stopped = false, timer;
      async function update() {
        let bitmap;
        try {
          if (document.hidden) return;
          const frame = await connection.request('camera', { name, timeout: 2 });
          if (stopped || !frame) return;
          bitmap = await createImageBitmap(new Blob([frame.jpeg], { type: 'image/jpeg' }));
          if (stopped) return;
          const width = bitmap.width;
          if (canvas.width !== width) canvas.width = width;
          if (canvas.height !== bitmap.height) canvas.height = bitmap.height;
          context.drawImage(bitmap, 0, 0, width, bitmap.height, 0, 0, width, bitmap.height);
        } catch (error) {
          if (stopped) return;
          stopped = true;
          context.clearRect(0, 0, canvas.width, canvas.height);
          toast(msg.wrist.previewError(error.message));
        } finally {
          bitmap?.close();
          if (!stopped) timer = setTimeout(update, document.hidden ? 1000 : 120);
        }
      }
      void update();
      return () => { stopped = true; clearTimeout(timer); };
    }

    return { stream };
  });
}
