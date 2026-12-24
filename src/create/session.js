import { msg } from '../locales/index.js';

export function createExecution(workspace, toast, mode = 'workspace') {
  const pending = new Map(),
    log = [];
  let current, output;
  const dispose = mode === 'rua' ? () => {} : workspace.subscribe(changed);
  function changed(changes, origin, move) {
    if (move || [...changes.values()].includes(undefined))
      for (const item of [...log, current]) {
        if (!item?.path || !changes.has(item.path) || changes.get(item.path) != null) continue;
        item.path = move && move.to + item.path.slice(move.from.length);
      }
    if (mode === 'agent' || origin !== 'kernel')
      for (const [path, value] of changes) pending.set(path, value);
  }
  function print(text, cell, error = false) {
    if (!text) return;
    const item = {
      cell,
      path: current?.path,
      text: String(text)
        .replace(/\x1b\[[0-9;]*m/g, '')
        .slice(-12000),
      error,
    };
    if (log.length >= 150) log.shift();
    log.push(item);
    if (current) {
      if (current.streams) {
        const key = error ? 'stderr' : 'stdout';
        current.streams[key] = (current.streams[key] + item.text).slice(-12000);
      }
      const value = current.text + item.text;
      current.cursor = Math.max(0, current.cursor - Math.max(0, value.length - 12000));
      current.text = value.slice(-12000);
    }
    output?.(item);
  }
  return {
    log,
    dispose,
    takeOutput() {
      if (!current) return '';
      const output = current.text.slice(current.cursor);
      current.cursor = current.text.length;
      return output;
    },
    listen(fn) {
      output = fn;
    },
    cancel(reason = 'Stopped') {
      if (current) current.cancelled ??= reason;
    },
    get owner() {
      return current?.owner;
    },
    begin(owner, name) {
      const changes = owner === 'rua' ? undefined : new Map(pending);
      if (changes) pending.clear();
      const path = name ? (workspace.files.has(name) ? name : undefined) : workspace.book;
      const streams = name === 'Shell' && owner === 'agent' ? { stdout: '', stderr: '' } : null;
      const done = new Promise((resolve) => {
        current = { owner, resolve, streams, text: '', cursor: 0, framesForChat: [], name, path };
      });
      return { changes, done };
    },
    finish(success, reason, reply) {
      current?.resolve({
        reply,
        success: !!success && !current.cancelled,
        reason: current.cancelled ?? reason,
        ...(current.streams ?? { output: current.text }),
        framesForChat: current.framesForChat,
      });
      current = null;
    },
    receive(data) {
      if (current?.cancelled) {
        if (data.type === 'files')
          for (const path of data.changes.keys()) pending.set(path, workspace.files.get(path));
        return;
      }
      if (data.type === 'files') {
        const accepted = new Map();
        for (const [path, value] of data.changes) {
          if (pending.has(path)) toast(msg.createMode.conflict + path);
          else accepted.set(path, value);
        }
        try {
          workspace.apply(accepted, current?.owner === 'agent' ? 'agent' : 'kernel');
        } catch (error) {
          for (const path of accepted.keys()) pending.set(path, workspace.files.get(path));
          print(error.message, current?.name, true);
        }
        return;
      }
      const { content, cell, kind } = data;
      if (!content) return;
      if (current?.owner === 'agent')
        for (const format of ['image/png', 'image/jpeg']) {
          const encoded = content.data?.[format];
          if (typeof encoded !== 'string') continue;
          current.framesForChat.push({ mediaType: format, data: encoded });
          break;
        }
      const error = kind === 'error' || content.name === 'stderr';
      print(
        content.text ?? content.traceback?.join('\n') ?? content.data?.['text/plain'],
        current?.name || cell,
        error,
      );
    },
    reset() {
      pending.clear();
      log.length = 0;
    },
  };
}
