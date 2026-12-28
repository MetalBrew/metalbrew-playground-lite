import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bridgeFiles } from './bridge-files.mjs';
import { createHash } from 'node:crypto';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dist = join(root, 'dist');
const files = readdirSync(dist, { recursive: true }).filter((name) => statSync(join(dist, name)).isFile());
const oversized = files.filter((name) => statSync(join(dist, name)).size > 25 * 1024 * 1024);
if (oversized.length) throw new Error(`超出 Makers 单文件 25 MiB 限制：${oversized.join(', ')}`);
for (const name of ['index.html', 'xr.html', 'phone/index.html', 'xr/metalbrew-xr.apk'])
  readFileSync(join(dist, name));
const guide = readFileSync(join(dist, 'bridge.md'), 'utf8');
const bridgePackage = join(root, 'packages/metalbrew-playground-local-bridge/package.json');
const { version } = JSON.parse(readFileSync(bridgePackage, 'utf8'));
if (!guide.includes('local-bridge `' + version + '`')) throw Error('Missing bridge version in guide');
for (const [url, name] of bridgeFiles) {
  if (url === '/bridge.md') continue;
  const bytes = readFileSync(join(dist, url));
  if (
    !bytes.equals(readFileSync(join(root, 'packages/metalbrew-playground-local-bridge', name))) ||
    !guide.includes(createHash('sha256').update(bytes).digest('hex')) ||
    !guide.includes('(' + url + ')')
  )
    throw Error('Bridge download mismatch: ' + url);
}
const publicAssets = join(root, 'public', 'assets');
for (const name of readdirSync(publicAssets, { recursive: true })) {
  const source = join(publicAssets, name);
  if (!statSync(source).isFile()) continue;
  if (!readFileSync(join(dist, 'assets', name)).equals(readFileSync(source))) {
    throw new Error(`直读静态资源与源码不一致：assets/${name}`);
  }
}
for (const name of files.filter((name) => name.endsWith('.css'))) {
  const css = readFileSync(join(dist, name), 'utf8');
  for (const [, selector, declarations] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (
      /(?:^|;)\s*-webkit-backdrop-filter\s*:/.test(declarations) &&
      !/(?:^|;)\s*backdrop-filter\s*:/.test(declarations)
    ) {
      throw new Error(`毛玻璃标准属性在构建中丢失：${name} ${selector}`);
    }
  }
}
const guides = new Set([
  '../python/index.jsonl',
  ...readdirSync(join(root, 'src/create/docs'), { recursive: true })
    .filter((path) => path.endsWith('.md'))
    .map((path) => './docs/' + path.replaceAll('\\', '/')),
]);
for (const name of files) {
  if (!name.endsWith('.js') || !guides.size) continue;
  const code = readFileSync(join(dist, name), 'utf8');
  for (const guide of guides) if (code.includes(guide)) guides.delete(guide);
}
if (guides.size) throw Error('Missing Agent guides: ' + [...guides].join(', '));
const pkg = JSON.parse(readFileSync(join(root, 'package.json')));
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'))).packages[''];
for (const group of ['dependencies', 'devDependencies']) {
  if (JSON.stringify(pkg[group]) !== JSON.stringify(lock[group])) throw new Error(`${group} 与锁文件不一致`);
}
console.log(
  `Makers 构建检查完成：${files.length} 个文件，最大 ${Math.max(...files.map((name) => statSync(join(dist, name)).size))} 字节`,
);
