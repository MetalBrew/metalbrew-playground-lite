import { normalizePath } from '../workspace/store.js';

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

export async function runJavaScript(code, mj, runtime, deviceBridge, args, signal) {
  const changes = new Map();
  const workspace = {
    write(path, value) {
      signal?.throwIfAborted();
      if (typeof value !== 'string' && !(value instanceof Uint8Array))
        throw Error('Expected text or Uint8Array');
      changes.set(normalizePath(path), value.slice());
    },
  };
  let output = '';
  const encode = (value) => JSON.stringify(value, (_, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v));
  function log(...args) {
    const line = args.map((v) => (typeof v === 'object' ? encode(v) : String(v))).join(' ');
    output = (output + line + '\n').slice(-12000);
  }
  let cancel;
  try {
    signal?.throwIfAborted();
    const execute = new AsyncFunction(
      'runtime',
      'mj',
      'model',
      'data',
      'extension',
      'console',
      'deviceBridge',
      'args',
      'signal',
      'workspace',
      '"use strict";\n' + code,
    );
    const stopped = new Promise((_, reject) => {
      cancel = () => reject(signal.reason);
      signal?.addEventListener('abort', cancel, { once: true });
    });
    const result = await Promise.race([
      execute(
        runtime,
        mj,
        runtime?.model,
        runtime?.data,
        runtime?.extension,
        { log, info: log, warn: log, error: log },
        deviceBridge,
        args,
        signal,
        workspace,
      ),
      stopped,
    ]);
    const json = encode(result ?? null);
    if (json == null || json.length > 1000000) throw Error('Return a JSON value up to 1M characters');
    return { success: true, output, result: JSON.parse(json), ...(changes.size && { changes }) };
  } catch (error) {
    return { success: false, output, reason: String(error?.message ?? error) };
  } finally {
    if (cancel) signal?.removeEventListener('abort', cancel);
  }
}
