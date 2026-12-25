import { locale, msg } from '../../../locales/index.js';
import { createPythonRuntime } from '../../../python/session.js';

export function createStudioRuntime(environment, generation, handlers, robot) {
  const runtime = createPythonRuntime(
    environment,
    () => new Worker(new URL('./compiler-worker.js', import.meta.url), { type: 'module', name: locale }),
  );
  const player =
    !robot && new Worker(new URL('./worker.js', import.meta.url), { type: 'module', name: locale });
  let mounted = false;
  let sequence = 0,
    pending,
    model,
    compiler = 'idle';
  const { promise: ready, resolve, reject } = Promise.withResolvers();
  let bufferedTrack, bufferedPositions;
  function send(type, value = {}, transfer = []) {
    const message = { type, id: generation, ...value };
    if (message.positions && message.track === bufferedTrack && message.positions === bufferedPositions)
      delete message.positions;
    player.postMessage(message, transfer);
    if (value.positions || type === 'reset') {
      bufferedTrack = value.track;
      bufferedPositions = value.positions;
    }
  }
  function startCompiler() {
    compiler = 'loading';
    mounted = false;
    runtime.connect(generation, { message, error });
    if (!player) return runtime.send('model', { robot });
    const { port1, port2 } = new MessageChannel();
    send('compiler', { port: port1 }, [port1]);
    runtime.send('model', { robot: model.robot, port: port2 }, [port2]);
  }
  function fail(error) {
    clearTimeout(pending?.timer);
    pending?.reject(error);
    pending = null;
  }
  function error(cause) {
    compiler = 'idle';
    reject(cause);
    fail(cause);
    handlers.error(cause);
  }
  const contexts = new Map();
  async function decode({ port, bytes, rate }) {
    try {
      if (!contexts.has(rate)) contexts.set(rate, new OfflineAudioContext(2, 1, rate));
      const buffer = await contexts.get(rate).decodeAudioData(bytes.buffer);
      const left = buffer.getChannelData(0),
        right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
      port.postMessage(
        { left, right, rate: buffer.sampleRate },
        right ? [left.buffer, right.buffer] : [left.buffer],
      );
    } catch (error) {
      port.postMessage({ error: error.message });
    } finally {
      port.close();
    }
  }
  function message(data) {
    if (data.type === 'decode') {
      void decode(data);
      return;
    }
    if (data.type === 'model-ready') {
      model = data;
      resolve(data);
    } else if (data.type === 'loaded') {
      compiler = 'ready';
      if (pending && pending.method !== 'measure_pose') dispatch();
    } else if (data.type === 'result') {
      if (!pending || data.request !== pending.request) return;
      const item = pending;
      pending = null;
      clearTimeout(item.timer);
      if (data.error) item.reject(Object.assign(new Error(data.error), { output: data.output }));
      else {
        if (item.method === 'python') mounted = true;
        item.resolve(data.value);
      }
      return;
    } else if (data.type === 'error') {
      error(new Error(data.message));
      return;
    } else if (data.type === 'validation-progress' && pending?.method === 'compile') {
      clearTimeout(pending.timer);
      pending.timer = setTimeout(cancel, 30000);
    }
    handlers.message(data);
  }
  if (player) {
    player.onmessage = ({ data }) => {
      if (data.id === generation) message(data);
    };
    player.onerror = error;
    send('load', { scene: environment.scene });
  } else message({ type: 'model-ready', robot });
  function dispatch() {
    const { request, method, value } = pending;
    clearTimeout(pending.timer);
    if (method !== 'python')
      pending.timer = setTimeout(cancel, method === 'export' || method === 'import' ? 120000 : 30000);
    if (method === 'measure_pose') send('call', { request, method, value });
    else {
      const samples = method === 'mix' && value.music?.samples;
      const payload = mounted && method === 'python' ? { ...value, files: undefined } : value;
      runtime.send('call', { request, method, value: payload }, samples ? [samples.buffer] : []);
    }
  }
  function cancel() {
    if (!pending) return;
    const restart = pending.method !== 'measure_pose';
    fail(new DOMException(msg.studio.executionStopped, 'AbortError'));
    if (!restart) return;
    runtime.dispose();
    startCompiler();
  }
  return {
    ready,
    send,
    call(method, value) {
      if (!model || pending) return Promise.reject(new Error(msg.studio.busy));
      const request = ++sequence;
      return new Promise((resolve, reject) => {
        pending = { request, resolve, reject, method, value };
        if (method === 'measure_pose' || compiler === 'ready') dispatch();
        else {
          pending.timer = setTimeout(cancel, 120000);
          if (compiler === 'idle') startCompiler();
        }
      });
    },
    cancel,
    dispose() {
      model = null;
      const reason = new DOMException(msg.loading.changed, 'AbortError');
      reject(reason);
      fail(reason);
      if (player) player.terminate();
      runtime.dispose();
    },
  };
}
