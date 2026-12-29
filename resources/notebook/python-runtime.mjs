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
const sdk = 'metalbrew-0.0.1.dev0-3-py3-none-any.whl';
const sdkHash = '207dc5c06334269f65b74d7969b4efcb9c8effca8fa02d91a90b8684b9fd40fc';
const cache = new URL('tmp/', root);
mkdirSync(cache, { recursive: true });
const file = new URL(sdk, cache);
if (!existsSync(file) || digest(readFileSync(file)) !== sdkHash) {
  const response = await fetch(
    'https://files.pythonhosted.org/packages/d4/ec/8d6220ef7cebab544d32c886d2d1b580e173399da8b10309772ae54ee6b9/' + sdk,
  );
  if (!response.ok) throw new Error(`MetalBrew SDK download: ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (digest(bytes) !== sdkHash) throw new Error('MetalBrew SDK checksum mismatch');
  writeFileSync(file, bytes);
}
const camera = ['metalbrew_sdk/camera/frame.py', 'metalbrew_sdk/camera/tags.py'];
const modules = unzipSync(readFileSync(file), { filter: ({ name }) => camera.includes(name) });
for (const path of camera) {
  // Lite uses the device exposure. Its SIM packets carry no exposure override.
  const source = Buffer.from(modules[path])
    .toString()
    .replace('from core.camera import', 'from ..geometry import')
    .replace('        ev=0,\n', '')
    .replace('self.sequence, self.ev = camera, sequence, ev', 'self.sequence = camera, sequence')
    .replace('            ev=value["ev"],\n', '')
    .replace('sequence=packet["sequence"],', 'sequence=packet["sequence"],\n            time=packet.get("time"),')
    .replace('Show a small color preview without resizing the captured arrays.', 'Display the native frame.')
    .replace('        preview.thumbnail((1152, 1152))\n', '');
  writeFileSync(new URL('src/python/' + path, root), source);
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
