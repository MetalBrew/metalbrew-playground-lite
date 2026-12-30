import cameraFrame from './real_camera.py?raw';
import packagesSource from './metalbrew_packages.py?raw';
import { manifest } from '../scenes/downloads.js';
import { locale, msg } from '../locales/index.js';
import { pythonResources } from '../notebook/environment.js';

let bundledVersions;

export async function loadPython(environment, downloads, progress, jsglobals = self) {
  let start = performance.now();
  const measure = (name) => {
    performance.measure('Lite Python · ' + name, { start });
    start = performance.now();
  };
  const keys = pythonResources(environment);
  const pythonKeys = new Map(keys.map((key) => [new URL(manifest[key].url).pathname, key]));
  const fetchOriginal = self.fetch;
  let stdlib;
  try {
    await downloads.load(keys);
    measure('resources');
    progress('python', 'active');
    const loader = keys.find((key) => key.endsWith('/pyodide.mjs'));
    if (!loader) throw Error(msg.notebook.dependenciesMissing);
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
    const { packages } = lockFileContents;
    for (const name of environment.packages)
      if (!packages[name.replaceAll('_', '-')]) throw Error(msg.notebook.packageMissing(name));
    bundledVersions ??= Object.fromEntries(
      Object.entries(packages).map(([name, pkg]) => [name, pkg.version]),
    );
    const py = await loadPyodide({
      jsglobals,
      indexURL,
      createPyodideModule,
      stdLibURL: stdlib,
      lockFileContents,
      packageBaseUrl: indexURL,
    });
    py.runPython(`__import__('os').environ['PLAYGROUND_LANGUAGE'] = '${locale}'`);
    measure('Pyodide');
    progress('python', 'done');
    for (const name of environment.packages) {
      progress(name, 'active');
      await py.loadPackage(name);
      measure(name);
      progress(name, 'done');
    }
    downloads.release(keys);
    return py;
  } finally {
    self.fetch = fetchOriginal;
    if (stdlib) URL.revokeObjectURL(stdlib);
  }
}

export function registerPackages(py, send, report = false) {
  let previous, timer;
  function refresh() {
    if (!report || timer) return;
    timer = setTimeout(() => {
      timer = null;
      collect();
    }, 250);
  }
  function collect() {
    const names = Object.keys(py.loadedPackages)
      .map((name) => name.toLowerCase().replaceAll('_', '-'))
      .sort();
    const key = names.join(',');
    if (key === previous) return;
    previous = key;
    const start = performance.now();
    const versions =
      names.every((name) => bundledVersions[name]) &&
      Object.values(py.loadedPackages).every((source) => source === 'default channel')
        ? bundledVersions
        : JSON.parse(py.runPython("__import__('metalbrew_packages').versions()"));
    performance.measure('Lite Python · versions', { start });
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
  return refresh;
}

export function installPythonSources(py, sources) {
  for (const [path, source] of Object.entries(sources)) {
    const file = path.replace(/^(?:\.\.\/)+(?:sdk|python)\//, '/home/pyodide/');
    py.FS.mkdirTree(file.slice(0, file.lastIndexOf('/')));
    // The wheel is regenerated on every build. Install the same adapter in both Python workers.
    if (file.endsWith('/metalbrew_sdk/camera/frame.py')) {
      py.FS.writeFile(file.replace('/frame.py', '/_frame.py'), source);
      py.FS.writeFile(file, cameraFrame);
    } else py.FS.writeFile(file, source);
  }
}
