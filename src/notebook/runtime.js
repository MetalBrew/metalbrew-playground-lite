import { locale } from '../locales/index.js';
import { notebookRuntimeEnvironment } from './environment.js';
import { createPythonRuntime } from '../python/session.js';

export const createNotebookRuntime = (environment) =>
  createPythonRuntime(
    notebookRuntimeEnvironment(environment),
    () => new Worker(new URL('./worker.js', import.meta.url), { type: 'module', name: locale }),
  );
