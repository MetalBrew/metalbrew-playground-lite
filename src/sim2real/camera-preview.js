import { msg } from '../locales/index.js';

export function remoteCameraMounts({ connection, info }, toast) {
  return ['left_wrist', 'right_wrist', 'global'].map((channel) => {
    const name = 'observation.images.' + channel;
    if (!Object.hasOwn(info.cameras, name)) return null;

    function stream(canvas) {
      const context = canvas.getContext('2d');
      let stopped = false,
        running = false,
        after;
      function stop() {
        stopped = true;
        document.removeEventListener('visibilitychange', update);
      }
      async function update() {
        if (running) return;
        running = true;
        try {
          while (!stopped && !document.hidden) {
            const frame = await connection.preview(name, after);
            if (stopped || document.hidden) break;
            if (!frame) throw Error(msg.robot.timeout);
            after = frame.sequence;
            const bitmap = await createImageBitmap(new Blob([frame.jpeg], { type: 'image/jpeg' }));
            try {
              if (stopped) break;
              if (canvas.width !== bitmap.width) canvas.width = bitmap.width;
              if (canvas.height !== bitmap.height) canvas.height = bitmap.height;
              context.drawImage(bitmap, 0, 0);
            } finally {
              bitmap.close();
            }
          }
        } catch (error) {
          if (stopped) return;
          stop();
          context.clearRect(0, 0, canvas.width, canvas.height);
          toast(msg.wrist.previewError(error.message));
        } finally {
          running = false;
        }
      }
      document.addEventListener('visibilitychange', update);
      void update();
      return stop;
    }

    return { stream };
  });
}
