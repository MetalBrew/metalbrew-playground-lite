import { tree, applyTree, cwd, lazyFiles } from './tree.js';
import { fileChanges, update } from '../workspace/filesystem.js';
import { runtime } from './host.js';

export async function shell(command, signal, folder, seen, writable) {
  const ctx = runtime(signal),
    dir = cwd(folder);
  const before = await tree('/', { folder, listOnly: true });
  for (const key of lazyFiles.keys()) before.delete(key);
  signal.throwIfAborted();
  const worker = new Worker(new URL('./shell-worker.js', import.meta.url), { type: 'module' });
  let timer, pending;
  const abort = () => pending.reject(signal.reason);
  worker.onerror = (e) => pending.reject(Error(e.message));
  worker.onmessage = async ({ data, ports }) => {
    if (!data.read) return pending.resolve(data);
    try {
      ports[0].postMessage({ text: await lazyFiles.get(data.read)() });
    } catch (error) {
      ports[0].postMessage({ error: error.message });
    } finally {
      ports[0].close();
    }
  };
  signal.addEventListener('abort', abort, { once: true });
  try {
    const framesForChat = [];
    let message = { entries: before, documents: [...lazyFiles.keys()], command, cwd: dir };
    for (;;) {
      pending = Promise.withResolvers();
      timer = setTimeout(() => pending.reject(Error('Shell timed out')), 30000);
      worker.postMessage(message);
      const data = await pending.promise;
      clearTimeout(timer);
      if (data.error) throw Error(data.error);
      if (runtime(signal) !== ctx) throw Error('Scene changed');
      await applyTree(before, data.entries, signal, writable);
      update(seen, data.entries);
      if (!data.python)
        return { exitCode: data.exitCode, stdout: data.stdout, stderr: data.stderr, framesForChat };
      if (dir !== '/workspace/' + ctx.project.id)
        throw Error('Python runs in the active scene. Select the bound scene first.');
      const {
        success,
        stdout,
        stderr,
        reason,
        framesForChat: frames,
      } = await ctx.runCode(data.source, 'Shell', 'agent');
      signal.throwIfAborted();
      if (runtime(signal) !== ctx) throw Error('Scene changed');
      framesForChat.push(...frames);
      const changes = fileChanges(before, ctx.project.files, dir + '/');
      update(before, changes);
      message = { success, stdout, stderr: [stderr, reason].filter(Boolean).join('\n'), changes };
    }
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    worker.terminate();
  }
}
