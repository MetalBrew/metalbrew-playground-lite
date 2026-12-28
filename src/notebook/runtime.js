import { sandboxWorker } from '../sandbox/worker.js';
import { createPythonRuntime } from '../python/session.js';
import { observePerformanceMode, performanceMode } from '../ui/performance-mode.js';
import { locale } from '../locales/index.js';

let spare;

export function releaseSpare() {
  spare?.worker.terminate();
  spare = null;
}

observePerformanceMode((enabled) => {
  if (enabled) releaseSpare();
});

export function prepareSpare() {
  if (spare || performanceMode) return;
  try {
    const worker = sandboxWorker('notebook');
    spare = { worker, locale, ready: false };
    worker.onerror = () => {
      if (spare?.worker === worker) releaseSpare();
    };
    worker.onmessage = ({ data }) => {
      if (spare?.worker !== worker) return;
      if (data.type === 'prepared') spare.ready = true;
      if (data.type === 'error') releaseSpare();
    };
    // No project, session, files, or device ports enter this sandbox.
    worker.postMessage({ type: 'prepare' });
  } catch {
    releaseSpare();
  }
}

function acquireWorker(route) {
  if (route?.backend !== 'real' && spare?.ready && spare.locale === locale) {
    const { worker } = spare;
    spare = null;
    return worker;
  }
  // Never wait for speculative work or return a live Worker to the spare slot.
  releaseSpare();
  return sandboxWorker('notebook');
}

export function createNotebookRuntime(environment) {
  return createPythonRuntime(environment, acquireWorker);
}
