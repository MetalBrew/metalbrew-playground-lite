import { createFrame } from '../sandbox/frame.js';
import bootstrap from '../sandbox/workspace-panel.js?raw';
import { panelFonts, panelStyles } from '../ui/home.js';
import { observeTheme, currentTheme } from '../ui/theme.js';
import { locale, msg } from '../locales/index.js';
import { ask } from '../ui/prompt.js';

export function mountPanel(parent, context, path) {
  const { project, status } = context;
  const { frame, ready } = createFrame(bootstrap, parent);
  frame.className = 'cr-panel-frame';
  frame.title = path;
  const { port1: port, port2 } = new MessageChannel();
  const html = project.files.get(path);
  const panel = context.entry?.config?.panels?.find((item) => item.path === path);
  const inputs = new Map([[path, html]]);
  let running = false,
    disposed = false,
    previous;
  function state() {
    const { backend, selected, ready, switching, busy } = status();
    return { backend, selected, ready: ready && !switching && !!(context.rolePanel || context.runJavaScript), busy,
      ...(context.rolePanel && { scene: context.rolePanel.state() }) };
  }
  function sync() {
    const current = state();
    if (previous && Object.keys(current).every((key) => current[key] === previous[key])) return;
    previous = current;
    port.postMessage({ status: current });
  }
  function read(name) {
    const source = project.files.get(name);
    if (typeof source !== 'string') throw Error('Missing file · ' + name);
    inputs.set(name, source);
    return source;
  }
  const approved = new Map();
  async function request({ method, code, args, backend, selected }) {
    if (context.rolePanel && (method === 'read' || method === 'asset') && !code.startsWith(context.rolePanel.root))
      throw Error('Resource outside character folder');
    if (method === 'read') return read(code);
    if (method === 'asset') {
      const bytes = project.files.get(code);
      if (bytes == null) throw Error('Missing file · ' + code);
      return bytes;
    }
    if (context.rolePanel) {
      if (method !== 'scene' || disposed || !frame.getClientRects().length) throw Error('Invalid scene request');
      return context.rolePanel.invoke(code, args);
    }
    if (method === 'stop') {
      if (running) context.stop();
      return;
    }
    if (method === 'open') return context.reveal(code);
    if (method === 'script') code = read(code);
    if (typeof code !== 'string' || !['run', 'script', 'python'].includes(method))
      throw Error('Invalid panel request');
    const check = () => {
      const now = state();
      if (
        disposed ||
        !frame.getClientRects().length ||
        !now.ready ||
        now.busy ||
        running ||
        backend !== now.backend ||
        selected !== now.selected
      )
        throw Error(msg.studio.busy);
    };
    check();
    const changed = [...inputs].filter(
      ([name, source]) =>
        approved.get(name) !== source && (project.state.imported || project.base.get(name) !== source),
    );
    if (changed.length) {
      if (
        !(await ask(msg.createMode.trustCode, msg.createMode.trustHint, msg.createMode.runTrusted, {
          source: changed.map(([name]) => name).join('\n'),
        }))
      )
        throw Error(msg.createMode.interrupted);
      check();
      for (const [name, source] of changed) approved.set(name, source);
    }
    running = true;
    const output = (item) => port.postMessage({ output: item });
    try {
      const result = await (method === 'python'
        ? context.runCode(code, path, 'user', false, output)
        : context.runJavaScript(code, path, 'user', args, output));
      if (!result?.success) throw Error(result?.reason || result?.output || msg.studio.busy);
      return { result: result.result, output: result.output };
    } finally {
      running = false;
    }
  }
  port.onmessage = async ({ data }) => {
    try {
      const value = await request(data);
      port.postMessage({ id: data.id, value });
    } catch (error) {
      port.postMessage({ id: data.id, error: error.message });
    }
  };
  const unwatch = observeTheme((theme) => port.postMessage({ theme }));
  ready.then(() => {
    if (disposed) return;
    previous = state();
    frame.contentWindow.postMessage(
      {
        html,
        path,
        params: panel?.params,
        css: panelStyles,
        locale,
        status: previous,
        theme: currentTheme(),
      },
      '*',
      [port2],
    );
    panelFonts(html).then((fonts) => port.postMessage({ fonts }));
  });
  return {
    sync,
    destroy() {
      disposed = true;
      if (running) context.stop();
      unwatch();
      port.close();
      frame.remove();
    },
  };
}
