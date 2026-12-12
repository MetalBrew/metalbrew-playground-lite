import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const output = join(root, 'tmp/studio/evaluation');
mkdirSync(output, { recursive: true });
const args = process.argv.slice(2), configPath = args.find((arg) => !arg.startsWith('--'));
const config = configPath ? JSON.parse(readFileSync(resolve(configPath), 'utf8')) : null;
const variantsOnly = args.includes('--prepare-variants');
const prepare = variantsOnly || args.includes('--prepare');
const cache = join(homedir(), '.cache/ms-playwright');
const executable = process.env.BROWSER_BIN || readdirSync(cache).filter((name) => name.startsWith('chromium-')).sort().reverse().flatMap((name) => ['chrome-linux64/chrome', 'chrome-linux/chrome'].map((path) => join(cache, name, path))).find(existsSync);
if (!executable) throw new Error('请用 BROWSER_BIN 指定 Chromium');
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5195', '--strictPort'], { cwd: root, stdio: 'ignore' });
let browser, socket, sessionId, sequence = 0;
const pending = new Map();
const call = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++sequence; pending.set(id, { resolve, reject });
  socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});
try {
  for (let i = 0; ; i++) {
    try { if ((await fetch('http://127.0.0.1:5195/resources/preview.html')).ok) break; } catch {}
    if (i === 100) throw new Error('评估服务器未启动');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  browser = spawn(executable, ['--headless', '--no-sandbox', '--enable-webgl', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--remote-debugging-port=0', `--user-data-dir=${join(output, 'browser')}`, 'about:blank']);
  const endpoint = await new Promise((resolve, reject) => {
    browser.on('error', reject); browser.on('exit', (code) => reject(new Error(`浏览器退出：${code}`)));
    browser.stderr.on('data', (data) => { const match = String(data).match(/DevTools listening on (ws:\/\/\S+)/); if (match) resolve(match[1]); });
  });
  socket = new WebSocket(endpoint); await new Promise((resolve) => socket.once('open', resolve));
  socket.on('message', (data) => {
    const result = JSON.parse(data), item = pending.get(result.id);
    if (item) { pending.delete(result.id); if (result.error) item.reject(new Error(result.error.message)); else item.resolve(result.result); }
  });
  const { targetId } = await call('Target.createTarget', { url: 'about:blank' });
  ({ sessionId } = await call('Target.attachToTarget', { targetId, flatten: true }));
  await call('Runtime.enable'); await call('Page.enable');
  await call('Page.navigate', { url: 'http://127.0.0.1:5195/resources/preview.html' });
  for (let i = 0; i < 100; i++) {
    const value = await call('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
    if (value.result.value === 'complete') break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const start = await call('Runtime.evaluate', { expression: `(async()=>{const {evaluate}=await import('/resources/studio/evaluate.js');window.studioEvaluation={events:[],done:false};evaluate(${JSON.stringify(config)},event=>window.studioEvaluation.events.push(event),${prepare},${variantsOnly}).then(result=>{window.studioEvaluation.result=result;window.studioEvaluation.done=true;});return true;})()`, awaitPromise: true, returnByValue: true });
  if (start.exceptionDetails) throw new Error('无法启动浏览器评估');
  let count = 0, finished = false;
  for (let i = 0; i < 1000; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const snapshot = await call('Runtime.evaluate', { expression: `({done:window.studioEvaluation.done,events:window.studioEvaluation.events.slice(${count})})`, returnByValue: true });
    if (!snapshot.result.value) throw new Error('评估页面被中断');
    const { done, events } = snapshot.result.value; count += events.length;
    for (const event of events) console.log(JSON.stringify(event));
    if (!done) continue;
    const response = await call('Runtime.evaluate', { expression: 'window.studioEvaluation.result', returnByValue: true });
    const result = response.result.value;
    if (prepare && result.passed) {
      const page = await call('Runtime.evaluate', { expression: `(async()=>{const page=await import('/src/scenes/D01_motion_generation/index.js');return page.examples.map(({id,source,mode})=>({id,source,mode}));})()`, awaitPromise: true, returnByValue: true });
      const physics = Object.fromEntries(['physics.mjb', 'physics.json'].map((name) => {
        const key = `scenes/D01_motion_generation/${name}`;
        return [key, createHash('sha256').update(readFileSync(join(root, 'public', key))).digest('hex').slice(0, 16)];
      }));
      const examples = page.result.value.map(({ id, source, mode }) => {
        const action = result.actions.find((action) => action.source === source);
        return { id, source, mode, result: { report: action.report, npzBase64: action.npzBase64 } };
      });
      const { value: interfaceVersion } = (await call('Runtime.evaluate', { expression: "(async()=> (await import('/src/studio/speech-data.js')).packageVersion)()", awaitPromise: true, returnByValue: true })).result;
      const folder = join(root, 'public/scenes/D01_motion_generation');
      const speechFolder = join(folder, 'speech');
      mkdirSync(speechFolder, { recursive: true });
      for (const [id, { meta, audio }] of Object.entries(result.dialogueFiles)) {
        writeFileSync(join(speechFolder, `${id}.json`), JSON.stringify(meta));
        writeFileSync(join(speechFolder, `${id}.wav`), Buffer.from(audio, 'base64'));
      }
      writeFileSync(join(folder, 'examples.json'), JSON.stringify({ interfaceVersion, physics, examples }));
    }
    for (const [i, action] of (result.actions || []).entries()) {
      writeFileSync(join(output, `motion-${i + 1}.${action.metadata.mode === 'direct' ? 'json' : 'py'}`), action.source);
      writeFileSync(join(output, `motion-${i + 1}.npz`), Buffer.from(action.npzBase64, 'base64')); delete action.npzBase64;
    }
    delete result.dialogueFiles;
    const json = JSON.stringify(result, null, 2);
    if (config?.apiKey && json.includes(config.apiKey)) throw new Error('评估输出意外包含凭据，拒绝保存');
    writeFileSync(join(output, 'results.json'), json);
    console.log(JSON.stringify({ passed: result.passed, checks: result.results.length, output }));
    if (!result.passed) process.exitCode = 1;
    finished = true; break;
  }
  if (!finished) throw new Error('浏览器评估超过总时限');
} catch (error) { console.error(config?.apiKey ? error.message.replaceAll(config.apiKey, '[key]') : error.message); process.exitCode = 1; }
finally { socket?.close(); browser?.kill(); server.kill(); }
