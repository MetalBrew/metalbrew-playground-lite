import { randomBytes } from 'node:crypto';
import { workshopRequest } from '../workshop/service.mjs';
import { Readable } from 'node:stream';
import { giftRequest } from '../gifts/service.mjs';

import { robotPrefix, robotSignal } from './sim2real.mjs';

export function apiDevelopment(env) {
  const giftEnv = { ...env, GIFT_STORAGE_KEY: randomBytes(32).toString('hex') };
  function memoryStore() {
    const rooms = new Map();
    return {
      async set(key, value) {
        rooms.set(key, value);
      },
      async get(key) {
        return rooms.get(key);
      },
      async setJSON(key, value) {
        rooms.set(key, value);
      },
      async delete(key) {
        rooms.delete(key);
      },
      async list({ prefix, limit }) {
        return {
          blobs: [...rooms.keys()]
            .filter((key) => key.startsWith(prefix))
            .slice(0, limit)
            .map((key) => ({ key })),
        };
      },
    };
  }
  const giftStore = memoryStore(),
    robotStore = memoryStore(),
    workshopStore = memoryStore();
  function attach(server) {
    server.middlewares.use(async (incoming, outgoing, next) => {
      const pathname = incoming.url?.split('?')[0];
      const gifts = pathname === '/api/gifts';
      const robot = pathname?.startsWith(robotPrefix + '/');
      const workshop = pathname?.startsWith('/api/workshop/');
      if (!workshop && !gifts && !robot) return next();
      const controller = new AbortController();
      const cancel = () => {
        if (!outgoing.writableEnded) controller.abort();
      };
      outgoing.on('close', cancel);
      try {
        const host = incoming.headers.host,
          protocol = incoming.socket.encrypted ? 'https' : 'http';
        const request = new Request(`${protocol}://${host}${incoming.url}`, {
          method: incoming.method,
          headers: incoming.headers,
          signal: controller.signal,
          ...(!['GET', 'HEAD'].includes(incoming.method)
            ? { body: Readable.toWeb(incoming), duplex: 'half' }
            : {}),
        });
        const clientId = incoming.socket.remoteAddress;
        const response = workshop
          ? await workshopRequest({ request, env, clientIp: clientId }, workshopStore)
          : gifts
            ? await giftRequest({ request, env: giftEnv, clientIp: clientId }, giftStore)
            : await robotSignal({ request, env, clientId, storeFactory: () => robotStore });
        if (outgoing.destroyed) return;
        outgoing.writeHead(response.status, Object.fromEntries(response.headers));
        outgoing.end(new Uint8Array(await response.arrayBuffer()));
      } catch {
        if (!outgoing.headersSent && !outgoing.destroyed)
          outgoing.writeHead(400, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          });
        if (!outgoing.destroyed) outgoing.end('{"error":"无效的请求"}');
      } finally {
        outgoing.off('close', cancel);
        incoming.resume();
      }
    });
  }
  return { name: 'api-development', configureServer: attach, configurePreviewServer: attach };
}
