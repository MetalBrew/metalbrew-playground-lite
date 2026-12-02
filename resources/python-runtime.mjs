import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import notebookPackages from './notebook-python.json' with { type: 'json' };

const root = new URL('../', import.meta.url);
const source = new URL('../node_modules/pyodide/', import.meta.url);
const version = JSON.parse(readFileSync(new URL('package.json', source))).version;
const target = new URL(`public/python/${version}/`, root);
mkdirSync(target, { recursive: true });
for (const name of ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip']) {
  copyFileSync(new URL(name, source), new URL(name, target));
}
const lock = JSON.parse(readFileSync(new URL('pyodide-lock.json', source)));
const { packages } = lock;
for (const [name, { url, package: npmPackage, ...item }] of Object.entries(notebookPackages)) {
  const sha256 = npmPackage
    ? createHash('sha256').update(readFileSync(new URL(`node_modules/${npmPackage}/pypi/${item.file_name}`, root))).digest('hex')
    : item.sha256;
  packages[name.replaceAll('_', '-')] = { ...item, name, sha256, package_type: 'package', install_dir: 'site' };
}
writeFileSync(new URL('pyodide-lock.json', target), JSON.stringify(lock) + '\n');
const required = new Set();
function include(name) {
  if (required.has(name)) return;
  if (!packages[name.replaceAll('_', '-')]) throw new Error(`Unknown Python package: ${name}`);
  packages[name.replaceAll('_', '-')].depends.forEach(include); required.add(name);
}
['numpy', 'scipy', 'matplotlib', 'pillow', 'opencv-python', 'pyodide-kernel', 'ipywidgets'].forEach(include);
await Promise.all([...required].map(async (name) => {
  const item = packages[name.replaceAll('_', '-')], wheel = new URL(item.file_name, target);
  if (existsSync(wheel) && createHash('sha256').update(readFileSync(wheel)).digest('hex') === item.sha256) return;
  const extra = notebookPackages[name];
  let bytes;
  if (extra?.package) {
    bytes = readFileSync(new URL(`node_modules/${extra.package}/pypi/${item.file_name}`, root));
  } else {
    const response = await fetch(extra?.url || `https://cdn.jsdelivr.net/pyodide/v${version}/full/${item.file_name}`);
    if (!response.ok) throw new Error(`${name} download: ${response.status}`);
    bytes = Buffer.from(await response.arrayBuffer());
  }
  if (createHash('sha256').update(bytes).digest('hex') !== item.sha256) throw new Error(`${name} checksum mismatch`);
  writeFileSync(wheel, bytes);
}));
console.log(`Python runtime ready: ${fileURLToPath(target)}`);
