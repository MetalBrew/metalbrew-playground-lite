import { environmentIdentity } from '../notebook/environment.js';

export function createPythonRuntime(environment, createWorker) {
  let worker,
    interrupt,
    connection,
    current,
    reusable = false,
    reuseTimer,
    modules = {},
    checkpoint;
  function send(type, value = {}, transfer = []) {
    worker?.postMessage({ type, id: current, ...value }, transfer);
  }
  function stop(type = 'stop') {
    if (interrupt) interrupt[0] = 2;
    send(type);
  }
  function fail(error) {
    clearTimeout(reuseTimer);
    worker.terminate();
    worker = null;
    reusable = false;
    connection?.message({ type: 'environment' });
    connection?.error(error);
  }
  function start(preserve = false) {
    clearTimeout(reuseTimer);
    worker?.terminate();
    reusable = false;
    interrupt =
      self.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined'
        ? new Uint8Array(new SharedArrayBuffer(1))
        : null;
    worker = createWorker();
    connection.message({ type: 'environment' });
    worker.onmessage = ({ data }) => {
      if (data.id !== current) return;
      if (data.type === 'checkpoint') {
        checkpoint = data.value;
        return;
      }
      if (data.type === 'loaded') {
        reusable = true;
        clearTimeout(reuseTimer);
      }
      if (data.type === 'package' && data.external) reusable = false;
      if (data.type === 'error') {
        reusable = false;
        clearTimeout(reuseTimer);
      }
      connection?.message(data);
    };
    worker.onerror = fail;
    send('load', {
      environment,
      modules,
      checkpoint: preserve ? checkpoint : null,
      interrupt: interrupt?.buffer,
    });
  }
  return {
    get identity() {
      return environmentIdentity(environment);
    },
    send,
    stop,
    updateScene({ xml, assets, robots }) {
      environment = { ...environment, physics: { ...environment.physics, xml, assets, robots } };
      checkpoint = null;
    },
    configure(next) {
      environment = next;
      checkpoint = null;
    },
    connect(id, handlers, sources = {}) {
      modules = sources;
      checkpoint = null;
      stop('suspend');
      connection = handlers;
      current = id;
      if (!reusable) {
        start();
        return;
      }
      reusable = false;
      send('reuse', { modules });
      reuseTimer = setTimeout(() => fail(new Error('Python worker did not suspend')), 800);
    },
    disconnect(id) {
      if (id !== current) return;
      stop('suspend');
      connection = null;
      clearTimeout(reuseTimer);
    },
    restart() {
      start(true);
    },
    dispose() {
      clearTimeout(reuseTimer);
      worker?.terminate();
      worker = null;
      connection = null;
      reusable = false;
    },
  };
}
