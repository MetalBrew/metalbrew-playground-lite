import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dist = join(root, 'dist');
const files = readdirSync(dist, { recursive: true }).filter((name) => statSync(join(dist, name)).isFile());
const oversized = files.filter((name) => statSync(join(dist, name)).size > 25 * 1024 * 1024);
if (oversized.length) throw new Error(`超出 Makers 单文件 25 MiB 限制：${oversized.join(', ')}`);
for (const name of ['index.html', 'phone/index.html', 'xr/metalbrew-xr.apk']) readFileSync(join(dist, name));
const pkg = JSON.parse(readFileSync(join(root, 'package.json')));
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'))).packages[''];
for (const group of ['dependencies', 'devDependencies']) {
  if (JSON.stringify(pkg[group]) !== JSON.stringify(lock[group])) throw new Error(`${group} 与锁文件不一致`);
}
console.log(`Makers 构建检查完成：${files.length} 个文件，最大 ${Math.max(...files.map((name) => statSync(join(dist, name)).size))} 字节`);
