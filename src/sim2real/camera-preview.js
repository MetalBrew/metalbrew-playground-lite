import { msg } from '../locales/index.js';

// Preview requests own their JPEGs. SDK frames are transferred to the Python worker.
export function remoteCameraMounts({ connection, info }, toast) {
  return ['left_wrist', 'right_wrist', 'global'].map(channel => {
    const name = 'observation.images.' + channel;
    if (!info.cameras?.includes(name)) return null;

    function stream(canvas) {
      const context = canvas.getContext('2d');
      let stopped = false, timer, failed = false;
      async function update() {
        let bitmap;
        try {
          if (document.hidden) return;
          const { jpeg } = await connection.request('camera', { name });
          if (stopped) return;
          bitmap = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }));
          if (stopped) return;
          // The head publishes a stereo pair. Show the left eye as in SIM.
          const width = channel === 'global' ? bitmap.width / 2 : bitmap.width;
          if (canvas.width !== width) canvas.width = width;
          if (canvas.height !== bitmap.height) canvas.height = bitmap.height;
          context.drawImage(bitmap, 0, 0, width, bitmap.height, 0, 0, width, bitmap.height);
          failed = false;
        } catch (error) {
          if (stopped) return;
          context.clearRect(0, 0, canvas.width, canvas.height);
          if (!failed) toast(msg.wrist.previewError(error.message));
          failed = true;
        } finally {
          bitmap?.close();
          if (!stopped) timer = setTimeout(update, failed || document.hidden ? 1000 : 120);
        }
      }
      void update();
      return () => { stopped = true; clearTimeout(timer); };
    }

    return { stream };
  });
}
