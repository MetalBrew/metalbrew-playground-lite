import { drawRectified } from './rectify.js';
import { msg } from '../locales/index.js';

export function streamCamera(channel, canvas, onError, painted) {
  const { connection, name } = channel;
  const context = canvas.getContext('2d');
  let unsubscribe, decoder, stalled, resizeTimer;
  let visible = false;
  const visibility = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    void update();
  });
  const size = new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(update, 150);
  });
  function showing() {
    return visible && !document.hidden && canvas.clientWidth && canvas.clientHeight;
  }
  let stopped = false,
    running = false;

  function stop() {
    stopped = true;
    visibility.disconnect();
    size.disconnect();
    clearTimeout(resizeTimer);
    release();
    document.removeEventListener('visibilitychange', update);
  }
  function release() {
    clearTimeout(stalled);
    unsubscribe?.();
    unsubscribe = undefined;
    if (decoder?.state === 'configured') decoder.close();
    decoder = undefined;
  }
  function fail(error) {
    if (stopped) return;
    stop();
    onError(error);
  }
  function stream(video) {
    const fit = canvas.style.objectFit === 'cover' ? Math.max : Math.min;
    const pixels = fit(canvas.clientHeight, (canvas.clientWidth * 9) / 16) * devicePixelRatio;
    const height = pixels <= 360 ? 360 : pixels <= 720 ? 720 : 1080;
    if (unsubscribe) return unsubscribe.resize(height);
    decoder = new VideoDecoder({
      output(frame) {
        try {
          draw(frame);
        } catch (error) {
          fail(error);
        } finally {
          frame.close();
        }
      },
      error: fail,
    });
    decoder.configure({ codec: video.codec, optimizeForLatency: true });
    function pending() {
      clearTimeout(stalled);
      stalled = setTimeout(() => draw(null), 2000);
    }
    pending();
    let waiting = false;
    unsubscribe = video.subscribe(
      name,
      height,
      (type, data) => {
        if (decoder.decodeQueueSize > 2) waiting = true;
        if (waiting && type !== 'key') return;
        waiting = false;
        pending();
        decoder.decode(
          new EncodedVideoChunk({ type, data, timestamp: Math.round(performance.now() * 1000) }),
        );
      },
      fail,
    );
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
      const width = bitmap.displayWidth ?? bitmap.width,
        height = bitmap.displayHeight ?? bitmap.height;
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      drawRectified(context, bitmap, channel.intrinsics);
    }
    painted?.();
  }
  async function update() {
    if (stopped || running) return;
    if (!showing()) return release();
    running = true;
    let after;
    try {
      if (connection.video) return stream(connection.video);
      while (!stopped && showing()) {
        const frame = await connection.request('camera', { name, after, preview: true });
        if (stopped || !showing()) break;
        if (frame) after = frame.sequence;
        let bitmap;
        try {
          if (frame) bitmap = await createImageBitmap(new Blob([frame.jpeg], { type: 'image/jpeg' }));
        } catch (error) {
          if (error.name !== 'InvalidStateError') throw error;
        }
        try {
          if (!stopped && showing()) draw(bitmap);
        } finally {
          bitmap?.close();
        }
      }
    } catch (error) {
      fail(error);
    } finally {
      running = false;
    }
  }
  document.addEventListener('visibilitychange', update);
  visibility.observe(canvas);
  size.observe(canvas);
  return stop;
}
