async function compileOCCT() {
  const { Downloads } = await import('../scenes/downloads.js');
  const [bytes] = await new Downloads(() => {}).load(['occt']);
  return WebAssembly.compile(bytes);
}

export function workerLimit({ hardwareConcurrency = 2, deviceMemory = 8 } = {}) {
  return Math.max(1, Math.min(4, Math.floor(hardwareConcurrency / 2), Math.floor(deviceMemory / 2)));
}

export function geometryPool({
  limit = workerLimit(globalThis.navigator),
  idle = 30000,
  create = (cad) =>
    cad
      ? new Worker(new URL('./cad-worker.js', import.meta.url), { type: 'module' })
      : new Worker(new URL('./mesh-worker.js', import.meta.url), { type: 'module' }),
  compile = compileOCCT,
} = {}) {
  const slots = new Set(),
    queue = [];
  let module;
  function release(slot) {
    clearTimeout(slot.timer);
    slots.delete(slot);
    slot.worker?.terminate();
    if (!slots.size && !queue.length) module = undefined;
  }
  function finish(slot, error, result, fatal = false) {
    const job = slot.job;
    slot.job = null;
    if (fatal) release(slot);
    else slot.timer = setTimeout(() => release(slot), idle);
    slot.timer?.unref?.();
    if (job) {
      if (error) job.reject(Error(error + ' · ' + job.input.path));
      else job.resolve(result);
    }
    pump();
  }
  async function start(slot, job) {
    slot.job = job;
    clearTimeout(slot.timer);
    try {
      if (slot.worker) {
        slot.worker.postMessage(job.input);
        return;
      }
      const worker = (slot.worker = create(slot.cad));
      worker.onerror = (event) => finish(slot, event.message || 'Geometry worker failed', null, true);
      worker.onmessageerror = () => finish(slot, 'Unreadable worker response', null, true);
      worker.onmessage = ({ data }) => finish(slot, data.error, data, data.fatal);
      if (slot.cad) {
        module ??= compile().catch((error) => {
          module = undefined;
          throw error;
        });
        const compiled = await module;
        if (slot.job !== job) return;
        worker.postMessage({ ...job.input, compiled });
      } else worker.postMessage(job.input);
    } catch (error) {
      if (slot.job === job) finish(slot, error.message, null, true);
    }
  }
  function pump() {
    while (queue.length) {
      const cad = !!queue[0].input.format;
      const free = [...slots].filter((s) => !s.job);
      let slot = free.find((s) => s.cad === cad);
      if (!slot) {
        if (slots.size >= limit) {
          if (!free.length) return;
          release(free[0]);
        }
        slots.add((slot = { cad }));
      }
      start(slot, queue.shift());
    }
  }
  return (input) =>
    new Promise((resolve, reject) => {
      queue.push({ input, resolve, reject });
      pump();
    });
}
