import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const output = join(root, 'tmp/edgeone-repository');
if (existsSync(output)) throw new Error(`导出目录已存在，请先归档或移走：${output}`);
mkdirSync(output, { recursive: true });
const files = ['src', 'scenarios', 'public', 'resources', 'cloud-functions', 'index.html', 'package.json', 'package-lock.json', 'vite.config.js', 'server.js', 'middleware.js', 'edgeone.json', '.env.example'];
for (const name of files) cpSync(join(root, name), join(output, name), { recursive: true, filter(path) {
  const name = relative(root, path);
  return name !== 'public/encoded' && !/\.(stl|pem|key|crt|cer|p12|jks|keystore)$/.test(name) && !name.split('/').some((part) => part === '__pycache__');
} });
writeFileSync(join(output, '.gitignore'), 'node_modules/\ndist/\ntmp/\n.edgeone/\n.env\n.env.*\n!.env.example\npublic/encoded/\n__pycache__/\n.ruff_cache/\n');
writeFileSync(join(output, 'AGENTS.md'), '# Playground Lite 开发规范\n\n本仓库是 Playground Lite 的独立部署快照；前端、资源和服务端函数均在本仓库内。\n\n- SDK 与 Notebook 修改遵循 [SDK 与 Notebook 规范](resources/notebook-sdk.md)。\n- 部署与访问控制遵循 [EdgeOne 部署说明](resources/edgeone/deployment.md)。\n- 保持本地 Vite/Node 调试与线上 Makers 共用前端。\n- 页面、资源、API 均须经过全路由访问许可中间件，不得将密码放入 VITE_ 变量。\n- 临时文件放 tmp/；不提交密钥、证书、.env、node_modules 或构建输出。\n- public/models、场景导出、预览图及 public/python 是部署输入，更新资源时必须一同提交。\n');
console.log(`已导出 ${readdirSync(output).length} 个顶层项目至 ${output}`);
