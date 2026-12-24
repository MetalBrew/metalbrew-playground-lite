import packagesSource from './metalbrew_packages.py?raw';
import { manifest } from '../scenes/downloads.js';
import { locale } from '../locales/index.js';
import { notebookResources } from '../notebook/environment.js';

export async function loadPython(environment, downloads, progress, jsglobals = self) {
  const resources = notebookResources(environment);
  const runtimeKeys = resources.python;
  const pythonKeys = new Map(
    [runtimeKeys, ...environment.packages.map((name) => resources[name])]
      .flat()
      .map((key) => [new URL(manifest[key].url).pathname, key]),
  );
  const packages = Object.fromEntries(
    environment.packages.map((name) => [name, downloads.load(resources[name])]),
  );
  const fetchOriginal = self.fetch;
  let stdlib;
  try {
    await downloads.load(runtimeKeys);
    progress('python', 'active');
    const loader = runtimeKeys.find((key) => key.endsWith('/pyodide.mjs'));
    const indexURL = new URL('.', manifest[loader].url).href;
    const [{ loadPyodide }, { default: createPyodideModule }] = await Promise.all([
      downloads.module(loader),
      downloads.module(loader.replace('pyodide.mjs', 'pyodide.asm.mjs')),
    ]);
    stdlib = URL.createObjectURL(
      new Blob([downloads.bytes(loader.replace('pyodide.mjs', 'python_stdlib.zip'))]),
    );
    self.fetch = (input, options) => {
      const url = typeof input === 'string' ? input : input.url || String(input);
      const key = pythonKeys.get(new URL(url, indexURL).pathname);
      return key && downloads.files.get(key)?.bytes
        ? Promise.resolve(
            new Response(downloads.bytes(key), {
              headers: {
                'Content-Type': key.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream',
              },
            }),
          )
        : fetchOriginal(input, options);
    };
    const lockFileContents = downloads.json(loader.replace('pyodide.mjs', 'pyodide-lock.json'));
    const root = loader.slice(0, loader.lastIndexOf('/') + 1);
    const version = root.split('/')[1];
    for (const entry of Object.values(lockFileContents.packages)) {
      const key = root + entry.file_name;
      if (!manifest[key])
        entry.file_name = 'https://cdn.jsdelivr.net/pyodide/v' + version + '/full/' + entry.file_name;
    }
    const py = await loadPyodide({
      jsglobals,
      indexURL,
      createPyodideModule,
      stdLibURL: stdlib,
      lockFileContents,
      packageBaseUrl: indexURL,
    });
    py.runPython(`__import__('os').environ['PLAYGROUND_LANGUAGE'] = '${locale}'`);
    progress('python', 'done');
    for (const name of environment.packages) {
      await packages[name];
      progress(name, 'active');
      await py.loadPackage(name);
      progress(name, 'done');
    }
    downloads.release(pythonKeys);
    return py;
  } finally {
    self.fetch = fetchOriginal;
    if (stdlib) URL.revokeObjectURL(stdlib);
  }
}

export function registerPackages(py, send, report = false) {
  let previous;
  function refresh(force = false) {
    if (!report) return;
    const names = Object.keys(py.loadedPackages)
      .map((name) => name.toLowerCase().replaceAll('_', '-'))
      .sort();
    const key = names.join(',');
    if (!force && key === previous) return;
    previous = key;
    const versions = JSON.parse(py.runPython("__import__('metalbrew_packages').versions()"));
    send('environment', {
      python: py.runPython("__import__('sys').version.split()[0]"),
      pyodide: py.version,
      packages: names.map((name) => [name, versions[name]]),
    });
  }
  py.registerJsModule('metalbrew_notebook', {
    packageStatus(name) {
      send('package', { name, external: true });
      if (!name) refresh();
    },
    async loadImports(source) {
      let failure, loading;
      try {
        await py.loadPackagesFromImports(source, {
          messageCallback(message) {
            if (!message.startsWith('Loading ')) return;
            loading = message.slice(8);
            send('package', { name: loading });
          },
          errorCallback(error) {
            failure = error;
          },
        });
        if (failure) throw Error(failure);
      } finally {
        if (loading) {
          send('package', { name: '' });
          refresh();
        }
      }
    },
  });
  py.FS.writeFile('/home/pyodide/metalbrew_packages.py', packagesSource);
  refresh();
  return refresh;
}
