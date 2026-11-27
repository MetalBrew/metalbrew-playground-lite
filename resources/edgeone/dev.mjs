import { Readable } from 'node:stream';
import { demoConfigPath, demoConfigRequest } from '../demo-config/service.mjs';
import { roboapiPrefix, roboapiRequest } from '../roboapi/gateway.mjs';

export function apiDevelopment(env) {
  const attempts = new Set();
  const store = {
    async set(key) { attempts.add(key); },
    async list({ prefix, limit }) {
      return { blobs: [...attempts].filter((key) => key.startsWith(prefix)).slice(0, limit).map((key) => ({ key })) };
    },
    async delete(key) { attempts.delete(key); },
  };
  function attach(server) {
    server.middlewares.use(async (incoming, outgoing, next) => {
      const pathname = incoming.url?.split('?')[0];
      const demo = pathname === demoConfigPath;
      if (!demo && pathname !== roboapiPrefix && !pathname?.startsWith(`${roboapiPrefix}/`)) return next();
      const controller = new AbortController();
      const cancel = () => { if (!outgoing.writableEnded) controller.abort(); };
      outgoing.on('close', cancel);
      try {
        const host = incoming.headers.host, protocol = incoming.socket.encrypted ? 'https' : 'http';
        const request = new Request(`${protocol}://${host}${incoming.url}`, {
          method: incoming.method, headers: incoming.headers, signal: controller.signal,
          ...(!['GET', 'HEAD'].includes(incoming.method) ? { body: Readable.toWeb(incoming), duplex: 'half' } : {}),
        });
        const clientId = incoming.socket.remoteAddress;
        const response = demo ? await demoConfigRequest({ request, env, clientId, demoStore: () => store }) : await roboapiRequest({ request, clientId });
        if (outgoing.destroyed) return;
        outgoing.writeHead(response.status, Object.fromEntries(response.headers));
        outgoing.end(new Uint8Array(await response.arrayBuffer()));
      } catch {
        if (!outgoing.headersSent && !outgoing.destroyed) outgoing.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        if (!outgoing.destroyed) outgoing.end(demo ? '{"error":"无效的演示配置请求"}' : '{"error":"无效的 RoboAPI 请求"}');
      } finally { outgoing.off('close', cancel); incoming.resume(); }
    });
  }
  return { name: 'api-development', configureServer: attach, configurePreviewServer: attach };
}
