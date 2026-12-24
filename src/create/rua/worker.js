import { registerCad } from '../../vision/cad-pose.js';
import { loadPython, registerPackages } from '../../python/runtime.js';
import { Downloads } from '../../scenes/downloads.js';
import session from './session.py?raw';

const sources = import.meta.glob(
  '../../python/metalbrew_sdk/{geometry,rua,browser,messages,camera/frame,camera/camera,camera/vision,camera/tags}.py',
  { eager: true, query: '?raw', import: 'default' },
);

let request, output, frames, running;
function print(line) {
  output = (output + line + '\n').slice(-24000);
}

async function init() {
  const py = await loadPython(
    { mode: 'python', packages: ['numpy', 'pillow'] },
    new Downloads(() => {}),
    () => {},
    Object.create(null),
  );
  registerCad(py);
  registerPackages(py, () => {});
  for (const [key, source] of Object.entries(sources)) {
    const file = '/home/pyodide/' + key.split('/python/')[1];
    py.FS.mkdirTree(file.slice(0, file.lastIndexOf('/')));
    py.FS.writeFile(file, source);
  }
  py.registerJsModule('metalbrew_bridge', { bridge: null });
  py.registerJsModule('rua_session', {
    activity(event) {
      self.postMessage({ activity: JSON.parse(event) });
    },
    invoke(payload, type) {
      if (!running || request) throw Error('Robot busy');
      return new Promise((resolve) => {
        request = resolve;
        self.postMessage({ payload, type });
      });
    },
    publish(bytes, shared, width, height) {
      frames.push({ data: bytes.toJs(), shared, width, height });
    },
  });
  py.setStdout({ batched: print });
  py.setStderr({ batched: print });
  return py.runPython(session + '\nexecute');
}

const ready = init().catch((error) => self.postMessage({ error: error.message }));
let queue = Promise.resolve(),
  prefix = '';
self.onmessage = ({ data }) => {
  if (data.reply) {
    const resolve = request;
    request = null;
    resolve?.(data.reply);
    return;
  }
  queue = queue.then(async () => {
    if (!frames) {
      output = '';
      frames = [];
    }
    const execute = await ready;
    if (!execute) return;
    if (data.skills && (await execute.callPromising(data.skills, false, data.solver)) == null) throw Error(output);
    running = true;
    if (data.partial) prefix += data.code;
    const saved = await execute.callPromising(
      data.partial ? prefix : data.code,
      !!data.partial,
      data.solver,
    );
    running = false;
    if (data.partial) return;
    prefix = '';
    const result = { success: saved != null, output, framesForChat: frames };
    self.postMessage(
      { result, skills: saved && JSON.parse(saved) },
      frames.map((f) => f.data.buffer),
    );
    frames = null;
  });
  queue.catch((error) => self.postMessage({ error: error.message }));
};
