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
    if (current?.javascript) for (const path of changes.keys()) current.edited.add(path);
    if (mode === 'agent' || origin !== 'kernel' || current?.javascript)
      for (const [path, value] of changes) pending.set(path, value);
  }
  function print(text, cell, error = false, displayOnly = false) {
    if (!text) return;
    const line = String(text).replace(/\x1b\[[0-9;]*m/g, '');
    const item = {
      cell,
      path: current?.path,
      text: line.slice(-12000),
      error,
    };
    if (log.length >= 150) log.shift();
    log.push(item);
    if (current && !displayOnly) {
      if (current.streams) {
        const key = error ? 'stderr' : 'stdout';
        current.streams[key] += line;
      } else if (current.owner === 'agent') {
        // Keep full tool output for paging. The UI log is independently bounded.
        current.text += line;
      } else {
        current.text = (current.text + item.text).slice(-12000);
      }
    }
    output?.(item);
    current?.onOutput?.(item);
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
    begin(owner, name, { javascript, onOutput } = {}) {
      const changes = owner === 'rua' || javascript ? undefined : new Map(pending);
      if (changes) pending.clear();
      const path = name ? (workspace.files.has(name) ? name : undefined) : workspace.book;
      const streams = name === 'Shell' && owner === 'agent' ? { stdout: '', stderr: '' } : null;
      const done = new Promise((resolve) => {
        current = {
          owner,
          resolve,
          streams,
          javascript,
          edited: javascript && new Set(),
          onOutput,
          text: '',
          cursor: 0,
          framesForChat: [],
          name,
          path,
        };
      });
      return { changes, done };
    },
    finish(success, reason, reply) {
      if (
        current?.javascript &&
        !current.cancelled &&
        !current.onOutput &&
        current.owner === 'user' &&
        success &&
        reply != null
      )
        print(JSON.stringify(reply), current.name, false, true);
      current?.resolve({
        ...(current.javascript ? { result: reply } : { reply }),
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
        if (current?.javascript) {
          try {
            for (const path of data.changes.keys())
              if (current.edited.has(path)) throw Error(msg.createMode.conflict + path);
            workspace.apply(data.changes, current.owner === 'agent' ? 'agent' : 'kernel');
          } catch (error) {
            current.cancelled = error.message;
            print(error.message, current.name, true);
          }
          return;
        }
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
      if (data.type === 'preview' && current?.owner === 'agent') {
        current.framesForChat.push(data.frame);
        return;
      }
      const { content, cell, kind } = data;
      if (!content) return;
      if (current?.owner === 'agent' || current?.onOutput)
        for (const format of ['image/png', 'image/jpeg']) {
          const encoded = content.data?.[format];
          if (typeof encoded !== 'string') continue;
          const frameSize = content.metadata?.[format]?.frameSize;
          const frame = { mediaType: format, data: encoded, frameSize };
          if (current.onOutput) current.onOutput({ frame });
          else current.framesForChat.push(frame);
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
