import { msg } from '../locales/index.js';

export function createExecution(workspace, toast) {
  const pending = new Map(), log = [];
  let current, output;
  workspace.subscribe((changes, origin) => {
    if (origin !== 'kernel') for (const [path, value] of changes) pending.set(path, value);
  });
  function print(text, cell, error = false) {
    if (!text) return;
    const item = { cell, text: String(text).replace(/\x1b\[[0-9;]*m/g, '').slice(-12000), error };
    if (log.length >= 150) log.shift();
    log.push(item);
    if (current) current.text = (current.text + item.text).slice(-12000);
    output?.(item);
  }
  return {
    log,
    listen(fn) { output = fn; },
    get owner() { return current?.owner; },
    begin(owner, name) {
      const changes = new Map(pending);
      pending.clear();
      const done = new Promise(resolve => { current = { owner, resolve, text: '', name }; });
      return { changes, done };
    },
    finish(success, reason) {
      current?.resolve({ success, reason, output: current.text });
      current = null;
    },
    receive(data) {
      if (data.type === 'files') {
        const accepted = new Map();
        for (const [path, value] of data.changes) {
          if (pending.has(path)) toast(msg.createMode.conflict + path);
          else accepted.set(path, value);
        }
        try { workspace.apply(accepted, current?.owner === 'agent' ? 'agent' : 'kernel'); }
        catch (error) {
          for (const path of accepted.keys()) pending.set(path, workspace.files.get(path));
          print(error.message, current?.name, true);
        }
        return;
      }
      const { content, cell, kind } = data;
      if (!content) return;
      const error = kind === 'error' || content.name === 'stderr';
      print(content.text ?? content.traceback?.join('\n') ?? content.data?.['text/plain'], current?.name || cell, error);
    },
    reset() { pending.clear(); log.length = 0; },
  };
}
