import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { createServer } from 'vite';
import WebSocket from 'ws';

export async function withPreview(
  { root, directory, port, viewport, gpu, path = '/resources/previews/preview.html' },
  run,
) {
  const host = '127.0.0.1';
  const server = await createServer({
    root,
    cacheDir: join(directory, 'vite'),
    server: { host, port, strictPort: true, hmr: false },
  });
  let browser,
    socket,
    sessionId,
    sequence = 0;
  try {
    await server.listen();
    const graphics = gpu
      ? [
          '--enable-gpu',
          '--ignore-gpu-blocklist',
          '--use-angle=vulkan',
          '--enable-features=Vulkan',
          '--disable-vulkan-surface',
        ]
      : ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'];
    browser = spawn(process.env.BROWSER_BIN || 'chromium', [
      '--headless',
      '--no-sandbox',
      '--enable-webgl',
      ...graphics,
      '--remote-debugging-port=0',
      `--user-data-dir=${join(directory, 'browser')}`,
      'about:blank',
    ]);
    const endpoint = await new Promise((resolve, reject) => {
      browser.once('error', reject);
      browser.once('exit', (code) => reject(new Error(`Chromium 退出：${code}`)));
      createInterface({ input: browser.stderr }).on('line', (line) => {
        const match = line.match(/DevTools listening on (ws:\/\/\S+)/);
        if (match) resolve(match[1]);
      });
    });
    socket = new WebSocket(endpoint);
    await once(socket, 'open');
    const pending = new Map();
    const loading = new AbortController();
    function fail(error) {
      for (const request of pending.values()) request.reject(error);
      pending.clear();
      loading.abort(error);
    }
    socket.on('error', fail);
    socket.on('close', () => fail(new Error('Chromium 连接已关闭')));
    socket.on('message', (data) => {
      const event = JSON.parse(data);
      if (event.method === 'Page.loadEventFired' && event.sessionId === sessionId) socket.emit('loaded');
      const request = pending.get(event.id);
      if (!request) return;
      pending.delete(event.id);
      if (event.error) request.reject(new Error(event.error.message));
      else request.resolve(event.result);
    });
    function call(method, params) {
      if (socket.readyState !== WebSocket.OPEN) throw new Error('Chromium 连接已关闭');
      const id = ++sequence;
      const request = Promise.withResolvers();
      pending.set(id, request);
      socket.send(JSON.stringify({ id, method, params, sessionId }));
      return request.promise;
    }
    const { targetId } = await call('Target.createTarget', { url: 'about:blank' });
    ({ sessionId } = await call('Target.attachToTarget', { targetId, flatten: true }));
    await call('Page.enable');
    if (viewport)
      await call('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: 1, mobile: false });
    const url = `http://${host}:${port}${path}`;
    await Promise.all([
      call('Page.navigate', { url }).then(({ errorText }) => {
        if (errorText) throw new Error(`${url}: ${errorText}`);
      }),
      once(socket, 'loaded', { signal: AbortSignal.any([loading.signal, AbortSignal.timeout(20000)]) }),
    ]);
    return await run(call);
  } finally {
    socket?.close();
    browser?.kill();
    await server.close();
  }
}
