import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { loadPyodide, version } from 'pyodide';

test('plain scripts stay light and IPython adopts the exact user namespace', async () => {
  const stdout = [],
    events = [];
  const indexURL = fileURLToPath(new URL('../../public/python/' + version + '/', import.meta.url));
  const py = await loadPyodide({ indexURL, stdout: (line) => stdout.push(line) });
  py.registerJsModule('metalbrew_notebook', { loadImports: async () => {}, packageStatus() {} });
  py.registerJsModule('metalbrew_output', { publish: (data) => events.push(JSON.parse(data)) });
  py.FS.mkdirTree('/home/pyodide/metalbrew_sdk/web');
  for (const [name, path] of Object.entries({
    metalbrew_script: 'metalbrew_playground/notebook/script',
    metalbrew_packages: 'metalbrew_packages',
    'metalbrew_sdk/web/messages': '../sdk/metalbrew_sdk/web/messages',
  })) {
    const source = await readFile(new URL('../../src/python/' + path + '.py', import.meta.url), 'utf8');
    py.FS.writeFile('/home/pyodide/' + name + '.py', source);
  }
  const script = py.pyimport('metalbrew_script');
  script.reset(false);
  assert.equal(script.needs_notebook("print('IPython')  # display()"), false);
  for (const source of [
    'from IPython.display import HTML',
    'import ipywidgets as w',
    'display(5)',
    '%time f()',
  ])
    assert.equal(script.needs_notebook(source), true);
  await script.execute(
    "import asyncio, sys\nawait asyncio.sleep(0)\nx = 3\ndef f(): return x+1\nprint('IPython' in sys.modules, __SIM__, __REAL__)\nf()",
    'a',
    '1',
  );
  assert.deepEqual(stdout.slice(-2), ['False True False', '4']);
  await assert.rejects(script.execute("x += 1\nraise ValueError('once')", 'a', '2'), /ValueError: once/);
  const richModules = () =>
    py.runPython("sum(name in __import__('sys').modules for name in ('IPython', 'ipywidgets'))");
  assert.equal(richModules(), 0);
  await py.loadPackage(['pyodide-kernel', 'ipywidgets'], { messageCallback() {} });
  const source = await readFile(
    new URL('../../src/python/metalbrew_playground/notebook/kernel.py', import.meta.url),
    'utf8',
  );
  py.FS.writeFile('/home/pyodide/metalbrew_kernel.py', source);
  const kernel = py.pyimport('metalbrew_kernel');
  assert.equal(richModules(), 2);
  kernel.adopt();
  assert.equal(kernel.execution_count(), 3);
  assert.equal(await kernel.execute('assert x == 4 and _ == 4\nx = 10\ndisplay(f())', 'b', '3'), true);
  assert.ok(events.some((e) => e.kind === 'display_data' && e.content.data['text/plain'] === '11'));
  kernel.reset(true);
  assert.equal(
    await kernel.execute("assert __REAL__ and not __SIM__ and 'x' not in globals()", 'c', '4'),
    true,
  );
  script.destroy();
  kernel.destroy();
});
