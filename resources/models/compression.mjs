import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { extname, join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';

const cache = new Map();
export function prepareCompression(root, directories, runtimes, scenes) {
  const folder = join(root, 'public/encoded');
  mkdirSync(folder, { recursive: true });
  const paths = directories.flatMap((directory) => {
    const source = join(root, 'public', directory);
    return readdirSync(source, { recursive: true })
      .filter((name) => /\.(wasm|bin)$/.test(name))
      .map((name) => join(source, name));
  });
  for (const file of scenes.values()) {
    if (
      /\.(bin|mjb|obj|step|stp|igs|iges|brep)$/i.test(file) ||
      (file.endsWith('.json') && statSync(file).size > 8 * 1024 * 1024)
    )
      paths.push(file);
  }
  paths.push(
    ...Object.values(runtimes)
      .filter((name) => name.endsWith('.wasm'))
      .map((name) => join(root, 'node_modules', name)),
  );
  const result = new Map();
  for (const path of paths) {
    const bytes = readFileSync(path),
      version = createHash('sha256').update(bytes).digest('hex').slice(0, 24);
    let item = cache.get(version);
    if (!item || !existsSync(join(root, 'public', item.key))) {
      const packed = gzipSync(bytes, { level: 9 });
      const packedVersion = createHash('sha256').update(packed).digest('hex').slice(0, 24);
      item = {
        key: `encoded/${packedVersion}${extname(path)}.gz`,
        size: packed.length,
        decodedSize: bytes.length,
        version,
      };
      writeFileSync(join(root, 'public', item.key), packed);
      cache.set(version, item);
    }
    result.set(path, item);
  }
  const used = new Set([...result.values()].map((item) => item.key));
  for (const name of readdirSync(folder)) if (!used.has(`encoded/${name}`)) unlinkSync(join(folder, name));
  return result;
}

export function removeRawCopies(root, output, files) {
  for (const path of files.keys()) {
    const name = relative(join(root, 'public'), path);
    if (name.startsWith('..')) continue;
    const target = join(output, name);
    if (existsSync(target)) unlinkSync(target);
  }
  const assets = join(output, 'assets');
  if (!existsSync(assets)) return;
  const versions = new Set([...files.values()].map((item) => item.version));
  for (const name of readdirSync(assets)) {
    if (!name.endsWith('.wasm')) continue;
    const path = join(assets, name),
      version = createHash('sha256').update(readFileSync(path)).digest('hex').slice(0, 24);
    if (versions.has(version)) unlinkSync(path);
  }
}
