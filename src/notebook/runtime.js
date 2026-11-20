import { createPythonRuntime } from '../python/session.js';

export const createNotebookRuntime = (environment) => createPythonRuntime(environment, () => new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }));
