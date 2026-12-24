import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withPreview } from './browser.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const gallery = process.argv.includes('--gallery');
const requested = process.argv.slice(2).filter((value) => value !== '--gallery');
const temporary = join(root, 'tmp/previews', gallery ? 'gallery' : '');
mkdirSync(temporary, { recursive: true });
const viewport = gallery ? { width: 720, height: 480 } : { width: 1536, height: 512 };
const captured = await withPreview(
  { root, directory: temporary, port: 5186, viewport, gpu: process.env.REVIEW_GPU },
  async (call) => {
    async function evaluate(expression) {
      const { result, exceptionDetails } = await call('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
      return result.value;
    }
    const candidates = gallery
      ? await evaluate('window.galleryTargets()')
      : readdirSync(join(root, 'src/scenes'), { recursive: true })
          .map((file) => file.replaceAll(sep, '/'))
          .filter((file) => file.includes('/runtime/') && file.endsWith('/scene.json'))
          .map((file) => dirname(file).replace('/runtime', ''));
    for (const name of requested) if (!candidates.includes(name)) throw new Error(`未知预览模型：${name}`);
    const names = requested.length ? [...new Set(requested)] : candidates;
    if (!names.length) throw new Error('没有可渲染的模型');
    for (const name of names)
      for (const theme of ['dark', 'light']) {
        const layers = await evaluate(
          `window.captureScene(${JSON.stringify(name)},${JSON.stringify(theme)},${gallery})`,
        );
        const target = join(temporary, name);
        mkdirSync(target, { recursive: true });
        for (const [layer, data] of Object.entries(layers))
          writeFileSync(join(target, `${theme}-${layer}.png`), Buffer.from(data.split(',')[1], 'base64'));
        console.log(`已渲染 ${name} ${theme}`);
      }
    return names;
  },
);
execFileSync(
  'uv',
  [
    'run',
    '--project',
    process.env.METALBREW_OS_ROOT || '../metalbrew_os_beta',
    '--no-sync',
    'python',
    'resources/native.py',
    'resources.previews.convert',
    ...(gallery ? ['--gallery'] : []),
    ...captured,
  ],
  { cwd: root, stdio: 'inherit' },
);
