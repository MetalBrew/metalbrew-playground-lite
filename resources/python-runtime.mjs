import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const source = new URL('../node_modules/pyodide/', import.meta.url);
const version = JSON.parse(readFileSync(new URL('package.json', source))).version;
const target = new URL(`public/python/${version}/`, root);
mkdirSync(target, { recursive: true });
for (const name of ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']) {
  copyFileSync(new URL(name, source), new URL(name, target));
}
const { packages } = JSON.parse(readFileSync(new URL('pyodide-lock.json', source)));
const required = new Set();
function include(name) {
  if (required.has(name)) return;
  if (!packages[name]) throw new Error(`Unknown Python package: ${name}`);
  packages[name].depends.forEach(include); required.add(name);
}
['numpy', 'scipy', 'matplotlib', 'pillow', 'opencv-python'].forEach(include);
await Promise.all([...required].map(async (name) => {
  const item = packages[name], wheel = new URL(item.file_name, target);
  if (existsSync(wheel) && createHash('sha256').update(readFileSync(wheel)).digest('hex') === item.sha256) return;
  const response = await fetch(`https://cdn.jsdelivr.net/pyodide/v${version}/full/${item.file_name}`);
  if (!response.ok) throw new Error(`${name} download: ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== item.sha256) throw new Error(`${name} checksum mismatch`);
  writeFileSync(wheel, bytes);
}));
console.log(`Python runtime ready: ${fileURLToPath(target)}`);
