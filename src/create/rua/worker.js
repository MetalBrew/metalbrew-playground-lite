import { registerCad } from '../../vision/cad-pose.js';
import { loadPython, registerPackages } from '../../python/runtime.js';
import { Downloads } from '../../scenes/downloads.js';
import session from './session.py?raw';

const sources = import.meta.glob(
  '../../python/metalbrew_sdk/{geometry,rua,browser,messages,camera/frame,camera/camera,camera/vision,camera/tags}.py',
  { eager: true, query: '?raw', import: 'default' },
);

// Python publishes frames in order. Size hints never enter the model's frame list.
let planned = [];
function reserve(sizes, currentOnly = false) {
  const next = sizes.toJs();
  if (currentOnly) next.push(...planned.slice(1));
  if (
    next.length === planned.length &&
    next.every(([w, h], i) => w === planned[i][0] && h === planned[i][1])
  )
    return;
  planned = next;
  self.postMessage({ planned });
}

let request,
  output = '',
  sourceEnd = 0;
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
      const activity = JSON.parse(event);
      if (activity.method) activity.sourceEnd = sourceEnd;
      self.postMessage({ activity });
    },
    invoke(payload, type) {
      if (!sourceEnd || request) throw Error('Robot busy');
      return new Promise((resolve) => {
        request = resolve;
        self.postMessage({ payload, type });
      });
    },
    reserve,
    publish(bytes, shared, width, height, preview) {
      planned.shift();
      const frame = { data: bytes.toJs(), shared, width, height, preview: preview?.toJs() };
      const transfer = [frame.data.buffer];
      if (frame.preview) transfer.push(frame.preview.buffer);
      self.postMessage({ frame }, transfer);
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
    const execute = await ready;
    if (!execute) return;
    if (data.skills && (await execute.callPromising(data.skills, false, data.solver)) == null)
      throw Error(output);
    if (data.partial) prefix += data.code;
    const code = data.partial ? prefix : data.code;
    sourceEnd = code.length;
    const saved = await execute.callPromising(code, !!data.partial, data.solver);
    sourceEnd = 0;
    if (data.partial) return;
    prefix = '';
    planned = [];
    self.postMessage({ result: { success: saved != null, output }, skills: saved && JSON.parse(saved) });
    output = '';
  });
  queue.catch((error) => self.postMessage({ error: error.message }));
};
