import { registerCad } from '../../vision/cad-pose.js';
import { loadPython, registerPackages } from '../../python/runtime.js';
import { Downloads } from '../../scenes/downloads.js';
import session from './session.py?raw';

const sources = import.meta.glob(
  [
    '../../python/metalbrew.py',
    '../../python/metalbrew_sdk/{geometry,jaw,rua,browser,messages,camera/frame,camera/camera,camera/vision,camera/tags}.py',
  ],
  { eager: true, query: '?raw', import: 'default' },
);

let planned = [];
function reserve(sizes, currentOnly = false) {
  const next = sizes.toJs();
  if (currentOnly) next.push(...planned.slice(1));
  if (next.length === planned.length && next.every(([w, h], i) => w === planned[i][0] && h === planned[i][1]))
    return;
  planned = next;
  self.postMessage({ planned });
}

const requests = new Map();
let output = '',
  sourceEnd = 0;
function print(line) {
  output += line + '\n';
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
      const views = type === 'views';
      if (!sourceEnd || requests.has(views)) throw Error('Robot busy');
      return new Promise((resolve) => {
        requests.set(views, resolve);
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
  return { py, execute: py.runPython(session + '\nexecute') };
}

const ready = init().catch((error) => self.postMessage({ error: error.message }));
let queue = Promise.resolve(),
  prefix = '';
self.onmessage = ({ data }) => {
  if (data.reply) {
    const resolve = requests.get(data.views);
    requests.delete(data.views);
    resolve?.(data.reply);
    return;
  }
  queue = queue.then(async () => {
    const runtime = await ready;
    if (!runtime) return;
    if (data.reset) return runtime.py.runPython('reset()');
    const { execute } = runtime;
    if (data.skills && (await execute.callPromising(data.skills, false, data.keyik)) == null) prefix = null;
    let saved;
    if (prefix !== null) {
      const code = data.partial ? (prefix += data.code) : data.code;
      sourceEnd = code.length;
      saved = await execute.callPromising(code, !!data.partial, data.keyik);
      sourceEnd = 0;
    }
    if (data.partial) return;
    prefix = '';
    planned = [];
    self.postMessage({ result: { success: saved != null, output }, skills: saved && JSON.parse(saved) });
    output = '';
  });
  queue.catch((error) => self.postMessage({ error: error.message }));
};
