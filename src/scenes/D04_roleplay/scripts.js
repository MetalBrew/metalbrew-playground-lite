import { createFrame } from '../../sandbox/frame.js';
import { createStudioRuntime } from '../D01_motion_generation/studio/runtime.js';

// Scene JS runs in a disposable worker inside Lite's opaque-origin sandbox.
function bootstrap() {
  window.addEventListener(
    'message',
    ({ data, ports: [port] }) => {
      const url = URL.createObjectURL(new Blob([data], { type: 'text/javascript' }));
      const worker = new Worker(url);
      worker.onmessage = (e) => port.postMessage(e.data);
      worker.onerror = (e) => port.postMessage({ error: e.message });
    },
    { once: true },
  );
}
function javascript(source, input, signal) {
  const { frame, ready } = createFrame(bootstrap);
  const { port1, port2 } = new MessageChannel();
  return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    port1.onmessage = ({ data }) => (data.error ? reject(Error(data.error)) : resolve(data.result));
    const code =
      '(async ({state,args})=>{\n' +
      source +
      '\n})(' +
      JSON.stringify(input) +
      ').then(result=>postMessage({result}),e=>postMessage({error:String(e)}))';
    ready.then(() => frame.contentWindow?.postMessage(code, '*', [port2]));
  }).finally(() => {
    port1.close();
    frame.remove();
  });
}
export function sceneScripts(environment, generation, handlers, robot) {
  let python;
  async function run(tool, input, abort) {
    const signal = AbortSignal.any([abort, AbortSignal.timeout(tool.python ? 90000 : 10000)]);
    signal.throwIfAborted();
    if (!tool.python) return javascript(tool.source, input, signal);
    python ??= createStudioRuntime(environment, generation, handlers, robot);
    const data = JSON.stringify(JSON.stringify(input));
    const source = tool.script
      ? tool.source
      : 'def run(state,args):\n' +
        tool.source
          .split('\n')
          .map((line) => '    ' + line)
          .join('\n');
    const code = `import json
${source}
print(json.dumps(run(**json.loads(${data})),allow_nan=False))`;
    const cancel = () => python?.cancel();
    signal.addEventListener('abort', cancel, { once: true });
    try {
      const result = await python.call('python', { files: new Map(), changes: new Map(), source: code });
      signal.throwIfAborted();
      if (!result.success) throw Error(result.output);
      return JSON.parse(result.output.trim().split('\n').at(-1));
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  }
  return {
    run,
    dispose() {
      python?.dispose();
      python = null;
    },
  };
}
