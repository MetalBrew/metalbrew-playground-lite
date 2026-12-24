import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { parseAst } from 'rolldown/parseAst';
import './check.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const name = process.argv[2] || 'edgeone-upload';
if (!/^[a-z0-9-]+$/.test(name)) throw new Error('打包名称仅支持小写字母、数字和连字符');
const output = join(root, 'tmp', name);
const archive = `${output}.zip`;
if (existsSync(output) || existsSync(archive)) throw new Error(`打包路径已存在：${output}`);

async function bundle(input, platform, requiredExport) {
  const build = await rolldown({ input: join(root, input), platform });
  try {
    const { output } = await build.generate({ format: 'es', codeSplitting: false });
    const chunk = output.find((item) => item.type === 'chunk');
    if (
      output.length !== 1 ||
      chunk.imports.some((name) => platform !== 'node' || !isBuiltin(name)) ||
      chunk.dynamicImports.length
    )
      throw new Error(`函数未完整打包：${input}`);
    const ast = parseAst(chunk.code);
    const exports = ast.body
      .filter((node) => node.type === 'ExportNamedDeclaration')
      .flatMap((node) => [
        node.declaration?.id?.name,
        ...node.specifiers.map((item) => item.exported.name || item.exported.value),
      ]);
    if (!exports.includes(requiredExport))
      throw new Error(`函数缺少可识别的命名导出 ${requiredExport}：${input}`);
    return chunk.code;
  } finally {
    await build.close();
  }
}

const middleware = await bundle('middleware.js', 'browser', 'middleware');
const functionEntries = ['phone', 'workshop', 'sim2real'].map(
  (name) => `cloud-functions/api/${name}/[[path]].js`,
);
functionEntries.push('cloud-functions/api/gifts.js');
const functions = await Promise.all(
  functionEntries.map(async (path) => ({ path, code: await bundle(path, 'node', 'onRequest') })),
);
cpSync(join(root, 'dist'), output, { recursive: true });
writeFileSync(join(output, 'middleware.js'), middleware);
for (const { path, code } of functions) {
  const target = join(output, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, code);
}
const config = JSON.parse(readFileSync(join(root, 'edgeone.json')));
writeFileSync(
  join(output, 'edgeone.json'),
  JSON.stringify(
    Object.fromEntries(
      ['headers', 'redirects', 'rewrites', 'cloudFunctions']
        .filter((key) => config[key])
        .map((key) => [key, config[key]]),
    ),
    null,
    2,
  ),
);
writeFileSync(
  join(output, 'package.json'),
  JSON.stringify({ name: 'metalbrew-playground-lite-upload', private: true, type: 'module' }),
);
execFileSync('zip', ['-q', '-r', archive, '.'], { cwd: output });
console.log(`直接上传包已生成：${archive}`);
