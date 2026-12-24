import { locale, msg } from '../../../locales/index.js';
export function createSpeechRuntime(resource = () => {}) {
  let worker,
    ready,
    id = 0;
  const pending = new Map();
  function close(error) {
    worker?.terminate();
    worker = ready = undefined;
    for (const item of pending.values()) item.reject(error);
    pending.clear();
  }
  function send(lines) {
    return new Promise((resolve, reject) => {
      const request = ++id;
      pending.set(request, { resolve, reject });
      worker.postMessage({ id: request, lines });
    });
  }
  function preload() {
    if (!ready) {
      worker = new Worker(new URL('./speech-worker.js', import.meta.url), { type: 'module', name: locale });
      worker.onmessage = ({ data }) => {
        if (data.type === 'download') {
          resource(data);
          return;
        }
        const item = pending.get(data.id);
        if (!item) return;
        pending.delete(data.id);
        if (data.error) item.reject(new Error(data.error));
        else item.resolve(data.result);
      };
      worker.onerror = (event) => close(new Error(event.message || msg.speech.workerFailed));
      ready = send().catch((error) => {
        close(error);
        throw error;
      });
    }
    return ready;
  }
  return {
    async synthesize(lines, signal) {
      signal?.throwIfAborted();
      const task = preload().then(() => {
        signal?.throwIfAborted();
        return send(lines);
      });
      if (!signal) return task;
      let abort;
      const stopped = new Promise((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
      });
      try {
        return await Promise.race([task, stopped]);
      } finally {
        signal.removeEventListener('abort', abort);
      }
    },
    dispose() {
      close(new DOMException(msg.loading.changed, 'AbortError'));
    },
  };
}
