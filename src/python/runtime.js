import { manifest } from '../scenes/resources.js';
import { locale } from '../locales/index.js';
import { notebookResources } from '../notebook/environment.js';

export async function loadPython(environment, downloads, progress) {
  const resources = notebookResources(environment);
  const runtimeKeys = resources.python;
  const pythonKeys = [runtimeKeys, ...environment.packages.map((name) => resources[name])].flat();
  const packages = Object.fromEntries(environment.packages.map((name) => [name, downloads.load(resources[name])]));
  const fetchOriginal = self.fetch;
  let stdlib;
  try {
    await downloads.load(runtimeKeys);
    progress('python', 'active');
    const loader = runtimeKeys.find((key) => key.endsWith('/pyodide.mjs'));
    const indexURL = new URL('.', manifest[loader].url).href;
    const [{ loadPyodide }, { default: createPyodideModule }] = await Promise.all([downloads.module(loader), downloads.module(loader.replace('pyodide.mjs', 'pyodide.asm.mjs'))]);
    stdlib = URL.createObjectURL(new Blob([downloads.bytes(loader.replace('pyodide.mjs', 'python_stdlib.zip'))]));
    self.fetch = (input, options) => {
      const url = typeof input === 'string' ? input : input.url || String(input);
      const key = pythonKeys.find((key) => new URL(manifest[key].url).pathname === new URL(url, indexURL).pathname);
      return key && downloads.files.get(key)?.bytes ? Promise.resolve(new Response(downloads.bytes(key), { headers: { 'Content-Type': key.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream' } })) : fetchOriginal(input, options);
    };
    const py = await loadPyodide({ indexURL, createPyodideModule, stdLibURL: stdlib, lockFileContents: downloads.json(loader.replace('pyodide.mjs', 'pyodide-lock.json')), packageBaseUrl: indexURL });
    py.runPython(`__import__('os').environ['PLAYGROUND_LANGUAGE'] = '${locale}'`);
    progress('python', 'done');
    for (const name of environment.packages) {
      await packages[name];
      progress(name, 'active'); await py.loadPackage(name); progress(name, 'done');
    }
    downloads.release(pythonKeys);
    return py;
  } finally { self.fetch = fetchOriginal; if (stdlib) URL.revokeObjectURL(stdlib); }
}
