import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const gallery = process.argv.includes('--gallery');
const requested = process.argv.slice(2).filter((value) => value !== '--gallery');
const temporary = join(root, 'tmp/previews', gallery ? 'gallery' : '');
mkdirSync(temporary, { recursive: true });
const cache = join(homedir(), '.cache/ms-playwright');
const browsers = existsSync(cache) ? readdirSync(cache).filter((name) => name.startsWith('chromium-')).sort().reverse().flatMap((name) => ['chrome-linux64/chrome', 'chrome-linux/chrome'].map((path) => join(cache, name, path))) : [];
const executable = process.env.BROWSER_BIN || browsers.find(existsSync) || 'chromium';
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5186', '--strictPort'], { cwd: root, stdio: 'ignore' });
let browser, socket;
const pending = new Map();
let sequence = 0, sessionId;
const call = (method, params = {}, session = sessionId) => new Promise((resolve, reject) => {
  const id = ++sequence;
  pending.set(id, { resolve, reject });
  socket.send(JSON.stringify({ id, method, params, ...(session ? { sessionId: session } : {}) }));
});
try {
  for (let attempt = 0; ; attempt++) {
    try { if ((await fetch('http://127.0.0.1:5186/resources/preview.html')).ok) break; } catch {}
    if (attempt > 100) throw new Error('预渲染服务器未启动');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  browser = spawn(executable, ['--headless', '--no-sandbox', '--enable-webgl', ...(process.env.REVIEW_GPU ? ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface'] : ['--enable-unsafe-swiftshader', '--use-angle=swiftshader']), '--remote-debugging-port=0', `--user-data-dir=${join(temporary, 'browser')}`, 'about:blank']);
  const endpoint = await new Promise((resolve, reject) => {
    browser.on('error', reject);
    browser.on('exit', (code) => reject(new Error(`预渲染浏览器退出：${code}`)));
    browser.stderr.on('data', (data) => { const match = data.toString().match(/DevTools listening on (ws:\/\/\S+)/); if (match) resolve(match[1]); });
  });
  socket = new WebSocket(endpoint);
  await new Promise((resolve, reject) => { socket.on('open', resolve); socket.on('error', reject); });
  socket.on('message', (data) => {
    const result = JSON.parse(data);
    const request = pending.get(result.id);
    if (!request) return;
    pending.delete(result.id);
    if (result.error) request.reject(new Error(result.error.message)); else request.resolve(result.result);
  });
  const { targetId } = await call('Target.createTarget', { url: 'about:blank' });
  ({ sessionId } = await call('Target.attachToTarget', { targetId, flatten: true }));
  await call('Page.enable');
  await call('Emulation.setDeviceMetricsOverride', { width: gallery ? 720 : 1536, height: gallery ? 480 : 512, deviceScaleFactor: 1, mobile: false });
  const loaded = new Promise((resolve) => {
    const listener = (data) => {
      const event = JSON.parse(data);
      if (event.method !== 'Page.loadEventFired' || event.sessionId !== sessionId) return;
      socket.off('message', listener);
      resolve();
    };
    socket.on('message', listener);
  });
  await call('Page.navigate', { url: 'http://127.0.0.1:5186/resources/preview.html' });
  await loaded;
  for (let attempt = 0; ; attempt++) {
    const { result } = await call('Runtime.evaluate', { expression: 'typeof window.captureScene' });
    if (result.value === 'function') break;
    if (attempt > 200) throw new Error('预渲染页面未就绪');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const candidates = gallery
    ? (await call('Runtime.evaluate', { expression: 'window.galleryTargets()', returnByValue: true })).result.value
    : readdirSync(join(root, 'public/scenes')).filter((name) => existsSync(join(root, 'public/scenes', name, 'scene.json')));
  const names = candidates.filter((name) => !requested.length || requested.includes(name));
  for (const name of names) for (const theme of ['dark', 'light']) {
    const response = await call('Runtime.evaluate', { expression: `window.captureScene(${JSON.stringify(name)},${JSON.stringify(theme)},${gallery})`, awaitPromise: true, returnByValue: true });
    if (response.exceptionDetails) throw new Error(JSON.stringify(response.exceptionDetails));
    for (const [layer, data] of Object.entries(response.result.value)) writeFileSync(join(temporary, `${name}-${theme}-${layer}.png`), Buffer.from(data.split(',')[1], 'base64'));
    console.log(`已渲染 ${name} ${theme}`);
  }
  await new Promise((resolve, reject) => {
    const conversion = spawn('uv', ['run', '--project', process.env.METALBREW_OS_ROOT || '../metalbrew_os_beta', '--no-sync', 'python', 'resources/native.py', 'resources.previews', ...(gallery ? ['--gallery', ...requested] : names)], { cwd: root, stdio: 'inherit' });
    conversion.on('error', reject);
    conversion.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`WebP 生成失败：${code}`)));
  });
} finally {
  socket?.close();
  browser?.kill();
  server.kill();
}
