import { locale, msg } from '../language.js';
import { createPythonRuntime } from '../python/session.js';

export function createStudioRuntime(environment, generation, handlers) {
  const runtime = createPythonRuntime(environment, () => new Worker(new URL('./worker.js', import.meta.url), { type: 'module', name: locale }));
  let sequence = 0, closed = false, executing = false, recovery;
  const pending = new Map();
  let resolveReady, rejectReady;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  runtime.connect(generation, { message(data) {
    if (data.type === 'loaded') { clearTimeout(recovery); recovery = null; executing = false; resolveReady(data); handlers.message(data); }
    else if (data.type === 'result') {
      const item = pending.get(data.request);
      if (!item) return;
      pending.delete(data.request); clearTimeout(item.timer); executing = false;
      if (data.error) item.reject(Object.assign(new Error(data.error), { output: data.output })); else item.resolve(data.value);
    } else if (data.type === 'error') { rejectReady(new Error(data.message)); fail(new Error(data.message)); handlers.error(new Error(data.message)); }
    else {
      if (data.type === 'validation-progress') {
        for (const item of pending.values()) {
          if (item.method !== 'compile') continue;
          clearTimeout(item.timer);
          item.timer = setTimeout(cancel, 30000);
        }
      }
      handlers.message(data);
    }
  }, error(error) { rejectReady(error); fail(error); handlers.error(error); } });
  function fail(error) {
    for (const item of pending.values()) { clearTimeout(item.timer); item.reject(error); }
    pending.clear(); executing = false;
  }
  function cancel() {
    runtime.send('pause');
    if (!executing) return;
    runtime.stop(); fail(new DOMException(msg.studio.executionStopped, 'AbortError'));
    recovery = setTimeout(() => { if (!closed) runtime.restart(); }, 800);
  }
  return {
    ready,
    get available() { return !closed && !executing && !recovery; },
    send: runtime.send,
    call(method, value) {
      if (closed || executing || recovery) return Promise.reject(new Error(msg.studio.busy));
      executing = true;
      const request = ++sequence;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { cancel(); }, method === 'compile' ? 30000 : 120000);
        pending.set(request, { resolve, reject, timer, method }); runtime.send('call', { request, method, value });
      });
    },
    cancel,
    dispose() { closed = true; clearTimeout(recovery); rejectReady(new DOMException(msg.loading.changed, 'AbortError')); fail(new DOMException(msg.loading.changed, 'AbortError')); runtime.dispose(); },
  };
}
