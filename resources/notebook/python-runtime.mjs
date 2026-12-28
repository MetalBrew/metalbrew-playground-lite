import { unzipSync } from 'fflate';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import notebookPackages from './notebook-python.json' with { type: 'json' };

const root = new URL('../../', import.meta.url);
const source = new URL('../../node_modules/pyodide/', import.meta.url);
const version = JSON.parse(readFileSync(new URL('package.json', source))).version;
const target = new URL(`public/python/${version}/`, root);
mkdirSync(target, { recursive: true });
for (const name of ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip']) {
  copyFileSync(new URL(name, source), new URL(name, target));
}
const lock = JSON.parse(readFileSync(new URL('pyodide-lock.json', source)));
const { packages } = lock;
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sdk = 'metalbrew-0.0.1.dev0-1-py3-none-any.whl';
const sdkHash = '5528b8ffd26d1d0bcc8c0245c4727180db8f2617f817b36190c0b8dbe8bef9d1';
const cache = new URL('tmp/', root);
mkdirSync(cache, { recursive: true });
const file = new URL(sdk, cache);
if (!existsSync(file) || digest(readFileSync(file)) !== sdkHash) {
  const response = await fetch(
    'https://files.pythonhosted.org/packages/4b/c7/3a230ddbc01d0cea1a37e42bf819d20a32ae95da039f332e4d9e6f66a82a/' + sdk,
  );
  if (!response.ok) throw new Error(`MetalBrew SDK download: ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (digest(bytes) !== sdkHash) throw new Error('MetalBrew SDK checksum mismatch');
  writeFileSync(file, bytes);
}
const modules = unzipSync(readFileSync(file));
for (const path of [
  'metalbrew.py',
  'metalbrew_sdk/geometry.py',
  'metalbrew_sdk/jaw.py',
  'metalbrew_sdk/camera/frame.py',
  'metalbrew_sdk/camera/tags.py',
]) {
  writeFileSync(new URL('src/python/' + path, root), modules[path]);
}
const local = new Map();
for (const [name, { url, package: npmPackage, ...item }] of Object.entries(notebookPackages)) {
  if (npmPackage) {
    const bytes = readFileSync(new URL(`node_modules/${npmPackage}/pypi/${item.file_name}`, root));
    local.set(name, bytes);
    item.sha256 = digest(bytes);
  }
  packages[name.replaceAll('_', '-')] = { ...item, name, package_type: 'package', install_dir: 'site' };
}
writeFileSync(new URL('pyodide-lock.json', target), JSON.stringify(lock) + '\n');
const required = new Map();
function include(name) {
  name = name.replaceAll('_', '-');
  if (required.has(name)) return;
  const item = packages[name];
  if (!item) throw new Error(`Unknown Python package: ${name}`);
  required.set(name, item);
  item.depends.forEach(include);
}
['numpy', 'scipy', 'matplotlib', 'pillow', 'opencv-python', 'pyodide-kernel', 'ipywidgets', 'micropip'].forEach(include);
await Promise.all(
  [...required.values()].map(async ({ name, file_name, sha256 }) => {
    const wheel = new URL(file_name, target);
    if (existsSync(wheel) && digest(readFileSync(wheel)) === sha256) return;
    let bytes = local.get(name);
    if (!bytes) {
      const response = await fetch(
        notebookPackages[name]?.url || `https://cdn.jsdelivr.net/pyodide/v${version}/full/${file_name}`,
      );
      if (!response.ok) throw new Error(`${name} download: ${response.status}`);
      bytes = Buffer.from(await response.arrayBuffer());
      if (digest(bytes) !== sha256) throw new Error(`${name} checksum mismatch`);
    }
    writeFileSync(wheel, bytes);
  }),
);
console.log(`Python runtime ready: ${fileURLToPath(target)}`);
