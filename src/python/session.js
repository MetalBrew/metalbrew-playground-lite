export function createPythonRuntime(environment, createWorker) {
  let worker,
    interrupt,
    connection,
    current,
    sources,
    mounted,
    checkpoint;
  function send(type, value = {}, transfer = []) {
    // Match agent kernels: mount the current files on first use, then send deltas.
    if (type === 'run' && !value.session && !mounted) value = { ...value, files: sources };
    worker?.postMessage({ type, id: current, ...value }, transfer);
  }
  function stop(type = 'stop') {
    if (interrupt) interrupt[0] = 2;
    send(type);
  }
  function fail(error) {
    worker.terminate();
    worker = null;
    connection?.message({ type: 'environment' });
    connection?.error(error);
  }
  function start(preserve = false, route) {
    worker?.terminate();
    interrupt =
      self.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined'
        ? new Uint8Array(new SharedArrayBuffer(1))
        : null;
    mounted = false;
    const instance = (worker = createWorker(route));
    connection.message({ type: 'environment' });
    worker.onmessage = ({ data }) => {
      if (instance !== worker || data.id !== current) return;
      if (data.type === 'checkpoint') {
        checkpoint = data.value;
        return;
      }
      if (data.type === 'finished' && data.session === 'workspace' && data.mounted) mounted = true;
      connection?.message(data);
    };
    worker.onerror = (error) => {
      if (instance === worker) fail(error);
    };
    send(
      'load',
      {
        environment:
          route?.backend === 'real' ? { mode: 'python', packages: environment.packages } : environment,
        route,
        checkpoint: preserve ? checkpoint : null,
        interrupt: interrupt?.buffer,
      },
      route?.devices.map((d) => d.port),
    );
  }
  return {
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
    connect(id, handlers, files) {
      sources = files;
      checkpoint = null;
      connection = handlers;
      current = id;
      start();
    },
    switchBackend(route, files) {
      sources = files;
      checkpoint = null;
      start(false, route);
    },
    disconnect(id) {
      if (id !== current) return;
      worker?.terminate();
      worker = null;
      connection = null;
    },
    restart() {
      start(true);
    },
    dispose() {
      worker?.terminate();
      worker = null;
      connection = null;
    },
  };
}
