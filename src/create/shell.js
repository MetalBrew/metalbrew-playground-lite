import { tree, applyTree, cwd } from './tree.js';
import { fileChanges, update } from './filesystem.js';
import { runtime } from './host.js';

export async function shell(command, signal) {
  const ctx = runtime(), dir = cwd();
  const before = await tree();
  signal.throwIfAborted();
  const worker = new Worker(new URL('./shell-worker.js', import.meta.url), { type: 'module' });
  let timer, pending;
  const abort = () => pending.reject(signal.reason);
  worker.onerror = e => pending.reject(Error(e.message));
  worker.onmessage = e => pending.resolve(e.data);
  signal.addEventListener('abort', abort, { once: true });
  try {
    let message = { entries: before, command, cwd: dir };
    for (;;) {
      pending = Promise.withResolvers();
      timer = setTimeout(() => pending.reject(Error('Shell timed out')), 30000);
      worker.postMessage(message);
      const data = await pending.promise;
      clearTimeout(timer);
      if (data.error) throw Error(data.error);
      if (runtime() !== ctx) throw Error('Scene changed');
      await applyTree(before, data.entries, signal);
      if (!data.python) return { exitCode: data.exitCode, stdout: data.stdout, stderr: data.stderr };
      if (dir !== '/workspace/' + ctx.project.id) throw Error('Python runs in the active scene. Select the bound scene first.');
      const { success, output, reason } = await ctx.runCode(data.source, 'Shell', 'agent');
      signal.throwIfAborted();
      if (runtime() !== ctx) throw Error('Scene changed');
      const changes = fileChanges(before, ctx.project.files, dir + '/');
      update(before, changes);
      message = { success, output, reason, changes };
    }
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    worker.terminate();
  }
}
