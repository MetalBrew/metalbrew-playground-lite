import { msg } from '../locales/index.js';

export function streamCamera(connection, name, canvas, onError, painted) {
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
          painted?.();
        } finally {
          bitmap.close();
        }
      }
    } catch (error) {
      if (stopped) return;
      stop();
      context.clearRect(0, 0, canvas.width, canvas.height);
      onError(error);
    } finally {
      running = false;
    }
  }
  document.addEventListener('visibilitychange', update);
  void update();
  return stop;
}
