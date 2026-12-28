import panelStart from './panel-start.js?raw';
import bootstrap from './page-start.js?raw';
import { createFrame, source } from './frame.js';
import { locale } from '../locales/index.js';
import { sharedExtension } from '../rendering/shared.js';

export function connect(files, options, parent, notify, initial, bundle = 'page', transfer = []) {
  const decoration = initial && new MessageChannel();
  const script = initial
    ? 'const initial=' +
      JSON.stringify(initial).replaceAll('<', '\\u003c') +
      ';\n' +
      panelStart +
      '\n' +
      bootstrap
    : bootstrap;
  const { frame, ready } = createFrame(script, parent);
  if (decoration) {
    decoration.port1.onmessage = ({ data }) => notify(data);
    ready.then(() => frame.contentWindow?.postMessage(null, '*', [decoration.port2]));
  }
  const { port1, port2 } = new MessageChannel();
  let serial = 0,
    disposed = false;
  const pending = new Map();
  function request(id, method, args) {
    return new Promise((resolve, reject) => {
      if (disposed) return reject(Error('Example disposed'));
      const timer = setTimeout(() => finish(null, 'Example timed out'), 30000);
      function finish(value, error) {
        clearTimeout(timer);
        pending.delete(id);
        if (error) reject(Error(error));
        else resolve(value);
      }
      pending.set(id, finish);
      if (id) {
        try {
          port1.postMessage({ id, method, args });
        } catch (error) {
          finish(null, error.message);
        }
      }
    });
  }
  port1.onmessage = ({ data }) => {
    if (disposed) return;
    if (data.id != null) pending.get(data.id)?.(data.value, data.error);
    else if (data.error) console.error(data.error);
    else notify(data);
  };
  let loaded;
  function activate(input) {
    if (loaded) return loaded;
    loaded = request(0);
    Promise.all([ready, source(bundle), options])
      .then(([, code, config]) => {
        if (disposed) return;
        frame.contentWindow.postMessage({ code, locale, files: input, ...config }, '*', [port2, ...transfer]);
      })
      .catch((error) => pending.get(0)?.(null, error.message));
    return loaded;
  }
  if (files) activate(files);
  return {
    frame,
    ready,
    activate,
    loaded,
    decorate: (data) => {
      if (!disposed) decoration.port1.postMessage(data);
    },
    send: (method, args) => {
      if (!disposed) port1.postMessage({ method, args });
    },
    call: (method, args) => request(++serial, method, args),
    dispose() {
      disposed = true;
      for (const finish of pending.values()) finish(null, 'Example disposed');
      decoration?.port1.close();
      port1.close();
      frame.remove();
    },
  };
}

export function panelFrame(files, options, parent, notify) {
  return connect(files, { panel: { replay: options.replay } }, parent, notify, options);
}

const assets = new WeakMap();
function projectAsset(bytes) {
  if (typeof bytes === 'string') return bytes;
  if (!assets.has(bytes)) assets.set(bytes, new Blob([bytes]));
  return assets.get(bytes);
}

export async function projectPage(snapshot, demo, rendering = 'shared', skipCommand = false) {
  const files = new Map();
  for (const [path, value] of snapshot) {
    if (path.startsWith('scene/scripts/') || path.endsWith('.json')) files.set(path, value);
    else if (path.startsWith('scene/assets/')) files.set(path, projectAsset(value));
  }
  const visual = {};
  if (rendering === 'private') visual.files = files;
  else if (files.has('scene/scripts/visual.js')) {
    visual.shared = async (context) => {
      const endpoint = connect(files, { shared: true }, null, () => {});
      try {
        await endpoint.loaded;
        const effect = await sharedExtension(context, endpoint.call);
        return {
          update: effect.update,
          dispose() {
            effect.dispose();
            endpoint.dispose();
          },
        };
      } catch (error) {
        endpoint.dispose();
        throw error;
      }
    };
  }
  const page = { visual, files, disposeModules() {} };
  if (!demo && (skipCommand || !files.has('scene/scripts/index.js'))) return page;
  const endpoint = connect(files, { demo }, null, () => {});
  try {
    const result = await endpoint.loaded;
    page.disposeModules = endpoint.dispose;
    if (result.command) {
      const { fromJSONSchema } = await import('zod');
      const { description, schema } = result.command;
      const shape = fromJSONSchema(schema).shape;
      page.sceneCommand = {
        description,
        schema: () => shape,
        message: (input, status) => endpoint.call('command', { input, status }),
      };
    }
    if (!demo && !result.command) endpoint.dispose();
    if (demo) {
      page.demoIntro = result.demoIntro;
      page.demoPanel = result.demoPanel;
      page.rows = result.rows;
      page.values = (status) => endpoint.call('rows', status);
      if (result.recording) page.recording = (recording) => endpoint.call('recording', recording);
    }
    return page;
  } catch (error) {
    endpoint.dispose();
    throw error;
  }
}
