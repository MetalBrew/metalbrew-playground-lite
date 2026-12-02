import { environmentIdentity } from '../notebook/environment.js';

export function createPythonRuntime(environment, createWorker) {
  let worker, interrupt, connection, current, loaded = false, healthy = true, reuseTimer, modules = {}, checkpoint;
  function send(type, value = {}, transfer = []) { worker?.postMessage({ type, id: current, ...value }, transfer); }
  function stop(type = 'stop') {
    if (interrupt) interrupt[0] = 2;
    send(type);
  }
  function start(preserve = false) {
    clearTimeout(reuseTimer);
    worker?.terminate();
    loaded = false; healthy = true;
    interrupt = self.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined' ? new Uint8Array(new SharedArrayBuffer(1)) : null;
    worker = createWorker();
    worker.onmessage = ({ data }) => {
      if (data.id !== current) return;
      if (data.type === 'checkpoint') { checkpoint = data.value; return; }
      if (data.type === 'loaded') { loaded = true; clearTimeout(reuseTimer); }
      if (data.type === 'error') { healthy = false; clearTimeout(reuseTimer); }
      connection?.message(data);
    };
    worker.onerror = (event) => { healthy = false; clearTimeout(reuseTimer); connection?.error(event); };
    send('load', { environment, modules, checkpoint: preserve ? checkpoint : null, interrupt: interrupt?.buffer });
  }
  return {
    identity: environmentIdentity(environment), send, stop,
    connect(id, handlers, sources = {}) {
      modules = sources; checkpoint = null;
      stop('suspend');
      connection = handlers;
      const reusable = worker && loaded && healthy;
      current = id;
      if (!reusable) { start(); return; }
      loaded = false;
      send('reuse', { modules });
      reuseTimer = setTimeout(start, 800);
    },
    disconnect(id) {
      if (id !== current) return;
      stop('suspend');
      connection = null;
      clearTimeout(reuseTimer);
    },
    restart() { start(true); },
    dispose() {
      clearTimeout(reuseTimer);
      worker?.terminate(); worker = null;
      connection = null; loaded = false;
    },
  };
}
