import { msg } from '../locales/index.js';

export function streamCamera(connection, name, canvas, onError, painted) {
  const context = canvas.getContext('2d');
  let stopped = false,
    running = false,
    width = 0,
    height = 0;
  const resize = new ResizeObserver(([{ contentRect }]) => {
    width = contentRect.width * devicePixelRatio;
    height = contentRect.height * devicePixelRatio;
  });
  resize.observe(canvas);

  function stop() {
    stopped = true;
    resize.disconnect();
    document.removeEventListener('visibilitychange', update);
  }
  function draw(bitmap) {
    if (!bitmap) {
      canvas.width = 480;
      canvas.height = 320;
      context.fillStyle = '#161616';
      context.fillRect(0, 0, 480, 320);
      context.fillStyle = 'white';
      context.font = '20px system-ui';
      context.textAlign = 'center';
      context.fillText(msg.camera.noFeed, 240, 160);
    } else {
      const scale = Math.min(1, Math.max(width / bitmap.width, height / bitmap.height) || 1);
      const w = Math.round(bitmap.width * scale);
      const h = Math.round(bitmap.height * scale);
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      context.drawImage(bitmap, 0, 0, w, h);
    }
    painted?.();
  }
  async function update() {
    if (running) return;
    running = true;
    let after;
    try {
      while (!stopped && !document.hidden) {
        const frame = await connection.request('camera', { name, after, preview: true });
        if (stopped || document.hidden) break;
        if (frame) after = frame.sequence;
        let bitmap;
        try {
          if (frame) bitmap = await createImageBitmap(new Blob([frame.jpeg], { type: 'image/jpeg' }));
        } catch (error) {
          if (error.name !== 'InvalidStateError') throw error;
        }
        try {
          if (!stopped && !document.hidden) draw(bitmap);
        } finally {
          bitmap?.close();
        }
      }
    } catch (error) {
      if (stopped) return;
      stop();
      onError(error);
    } finally {
      running = false;
    }
  }
  document.addEventListener('visibilitychange', update);
  void update();
  return stop;
}
