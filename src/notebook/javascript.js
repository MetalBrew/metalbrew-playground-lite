// Synchronous so the simulation cannot advance or change backends during a call.
export function runJavaScript(code, mj, runtime) {
  let output = '';
  const encode = (value) => JSON.stringify(value, (_, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v));
  function log(...args) {
    const line = args.map((v) => (typeof v === 'object' ? encode(v) : String(v))).join(' ');
    output = (output + line + '\n').slice(-12000);
  }
  try {
    const execute = new Function(
      'runtime',
      'mj',
      'model',
      'data',
      'extension',
      'console',
      '"use strict";\n' + code,
    );
    const result = execute(runtime, mj, runtime.model, runtime.data, runtime.extension, {
      log,
      info: log,
      warn: log,
      error: log,
    });
    if (result instanceof Promise) {
      result.catch(() => {});
      throw Error('Expected a synchronous JavaScript result');
    }
    const json = encode(result ?? null);
    if (json == null || json.length > 1000000) throw Error('Return a JSON value up to 1M characters');
    return { success: true, output, result: JSON.parse(json) };
  } catch (error) {
    return { success: false, output, reason: String(error?.message ?? error) };
  }
}
