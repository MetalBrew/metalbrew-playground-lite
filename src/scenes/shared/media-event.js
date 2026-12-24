import { msg } from '../../locales/index.js';

export function mediaEvent(video, name, signal, update = () => {}) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const events = new AbortController();
    const options = { once: true, signal: events.signal };
    function finish(error) {
      events.abort();
      if (error) reject(error);
      else resolve();
    }
    signal.addEventListener('abort', () => finish(signal.reason), options);
    video.addEventListener(name, () => finish(), options);
    video.addEventListener('error', () => finish(new Error(msg.imitation.format)), options);
    update();
  });
}
