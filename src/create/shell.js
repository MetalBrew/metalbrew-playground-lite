import { tree, applyTree, cwd } from './tree.js';
import { runtime } from './host.js';

export async function shell(command, signal) {
  const ctx = runtime();
  let before = await tree();
  signal.throwIfAborted();
  const worker = new Worker(new URL('./shell-worker.js', import.meta.url), { type: 'module' });
  let timer, abort;
  try {
    return await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      worker.onerror = e => reject(Error(e.message));
      function timeout() { timer = setTimeout(() => reject(Error('Shell timed out')), 30000); }
      worker.onmessage = async ({ data }) => {
        clearTimeout(timer);
        try {
          if (data.error) throw Error(data.error);
          if (runtime() !== ctx) throw Error('Scene changed');
          await applyTree(before, data.entries, signal);
          if (!data.python) {
            resolve({ exitCode: data.exitCode, stdout: data.stdout, stderr: data.stderr });
            return;
          }
          if (cwd() !== '/workspace/' + ctx.project.id) throw Error('Python runs in the active scene. Select the bound scene first.');
          const result = await ctx.runCode(data.source, 'Shell', 'agent');
          before = await tree();
          signal.throwIfAborted();
          worker.postMessage({ ...result, entries: before });
          timeout();
        } catch (error) { reject(error); }
      };
      worker.postMessage({ entries: before, command, cwd: cwd() });
      timeout();
    });
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    worker.terminate();
  }
}
