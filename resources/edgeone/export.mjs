import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const output = join(root, 'tmp/edgeone-repository');
if (existsSync(output)) throw new Error(`导出目录已存在，请先归档或移走：${output}`);
mkdirSync(output, { recursive: true });
const files = ['ideas', 'src', 'scenarios', 'public', 'resources', 'cloud-functions', 'index.html', 'package.json', 'package-lock.json', 'vite.config.js', 'server.js', 'middleware.js', 'edgeone.json', '.env.example', 'AGENTS.md', '.gitignore', 'ruff.toml', 'design-qa.md'];
for (const name of files) cpSync(join(root, name), join(output, name), { recursive: true, filter(path) {
  const name = relative(root, path);
  return name !== 'public/encoded' && !/\.(stl|pem|key|crt|cer|p12|jks|keystore)$/.test(name) && !name.split('/').some((part) => part === '__pycache__');
} });
console.log(`已导出 ${readdirSync(output).length} 个顶层项目至 ${output}`);
