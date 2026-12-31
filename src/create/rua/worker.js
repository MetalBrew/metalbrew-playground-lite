import { registerCad } from '../../vision/cad-pose.js';
import { installPythonSources, loadPython, registerPackages } from '../../python/runtime.js';
import { Downloads } from '../../scenes/downloads.js';

const sources = import.meta.glob(
  [
    '../../sdk/metalbrew_sdk/{geometry,rua/__init__,web/bridge,web/messages,camera/*}.py',
    '../../python/metalbrew_harness/*.py',
    '!../../python/metalbrew_harness/workspace.py',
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
let sequence = 0,
  output = '',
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
  installPythonSources(py, sources);
  py.registerJsModule('metalbrew_bridge', { bridge: null });
  py.registerJsModule('rua_session', {
    activity(event) {
      const activity = JSON.parse(event);
      if (activity.method) activity.sourceEnd = sourceEnd;
      self.postMessage({ activity });
    },
    schedule(callback) {
      const task = callback.copy();
      const done = Promise.resolve()
        .then(() => task.callPromising())
        .finally(() => task.destroy());
      done.catch((error) => self.postMessage({ error: error.message }));
      return done;
    },
    invoke(payload, type, background = false) {
      if (!sourceEnd && !background) throw Error('No active cell');
      const id = ++sequence;
      return new Promise((resolve) => {
        requests.set(id, resolve);
        self.postMessage({ id, payload, type, background });
      });
    },
    reserve,
    publish(bytes, shared, width, height, metadata) {
      planned.shift();
      const frame = {
        ...JSON.parse(metadata),
        data: bytes.toJs(),
        shared,
        width,
        height,
      };
      self.postMessage({ frame }, [frame.data.buffer]);
    },
  });
  py.setStdout({ batched: print });
  py.setStderr({ batched: print });
  return py.runPython('from metalbrew_harness.session import execute\nexecute');
}

const ready = init().catch((error) => self.postMessage({ error: error.message }));
let queue = Promise.resolve(),
  prefix = '';
self.onmessage = ({ data }) => {
  if (data.reply) {
    const resolve = requests.get(data.id);
    requests.delete(data.id);
    resolve?.(data.reply);
    return;
  }
  queue = queue.then(async () => {
    const execute = await ready;
    if (!execute) return;
    const run = (code, partial) =>
      execute.callPromising(code, partial, data.ik, data.autoObserve, data.team, data.recording);
    if (data.skills && (await run(data.skills, false)) == null) prefix = null;
    let saved;
    if (prefix !== null) {
      const code = data.partial ? (prefix += data.code) : data.code;
      sourceEnd = code.length;
      saved = await run(code, !!data.partial);
      sourceEnd = 0;
    }
    if (data.partial) return;
    prefix = '';
    planned = [];
    self.postMessage({ result: { success: saved != null, output }, ...(saved && JSON.parse(saved)) });
    output = '';
  });
  queue.catch((error) => self.postMessage({ error: error.message }));
};
