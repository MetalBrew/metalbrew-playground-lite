import { registerCad } from '../../vision/cad-pose.js';
import { loadPython, registerPackages } from '../../python/runtime.js';
import { Downloads } from '../../scenes/downloads.js';
import session from './session.py?raw';

const sources = import.meta.glob('../../python/metalbrew_sdk/{geometry,rua,_browser,_messages,camera/frame,camera/vision,camera/_tags}.py',
  { eager: true, query: '?raw', import: 'default' });

let request, output, frames, running;
function print(line) { output = (output + line + '\n').slice(-24000); }

async function init(team) {
  const py = await loadPython({ mode: 'python', packages: ['numpy', 'pillow'] }, new Downloads(() => {}), () => {}, Object.create(null));
  registerCad(py);
  registerPackages(py, () => {});
  for (const [key, source] of Object.entries(sources)) {
    const file = '/home/pyodide/' + key.split('/python/')[1];
    py.FS.mkdirTree(file.slice(0, file.lastIndexOf('/')));
    py.FS.writeFile(file, source);
  }
  py.registerJsModule('_metalbrew', { bridge: null });
  py.registerJsModule('_rua', {
    team,
    activity(event) { self.postMessage({ activity: JSON.parse(event) }); },
    invoke(payload, type) {
      if (!running || request) throw Error('Robot busy');
      return new Promise(resolve => {
        request = resolve;
        self.postMessage({ payload, type });
      });
    },
    publish(bytes, shared) {
      const data = bytes.toJs();
      frames.push({ data: new Uint8Array(data), shared });
    },
  });
  py.setStdout({ batched: print });
  py.setStderr({ batched: print });
  return py.runPython(session + '\nexecute');
}

let ready;
self.onmessage = async ({ data }) => {
  if (data.reply) {
    const resolve = request;
    request = null;
    resolve?.(data.reply);
    return;
  }
  output = '';
  frames = [];
  running = true;
  try {
    const execute = await (ready ??= init(!!data.team));
    const success = await execute.callPromising(data.code);
    self.postMessage({ result: { success, output, framesForChat: frames } }, frames.map(f => f.data.buffer));
  } catch (error) { self.postMessage({ error: error.message }); }
  finally { running = false; frames = null; }
};
