import { mkdir, readFile, readdir, rename, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { webcrypto } from 'node:crypto';
import { Readable } from 'node:stream';
import { ideasGate, isIdeasPath } from './access.mjs';

globalThis.crypto ??= webcrypto;

export function ideasDevelopment(root) {
  return {
    name: 'ideas-development',
    async configureServer(server) {
      const env = {};
      const directory = join(root, 'tmp/ideas/local-store');
      await mkdir(directory, { recursive: true });
      const store = {
        async get(key, options) {
          try {
            const bytes = await readFile(join(directory, key));
            return options?.type === 'arrayBuffer' ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : JSON.parse(bytes.toString());
          } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
        },
        async set(key, value) {
          const path = join(directory, key), temporary = `${path}.${crypto.randomUUID()}.tmp`;
          await mkdir(join(path, '..'), { recursive: true });
          await writeFile(temporary, new Uint8Array(value)); await rename(temporary, path);
        },
        async setJSON(key, value) { return this.set(key, new TextEncoder().encode(JSON.stringify(value))); },
        async delete(key) {
          try { await unlink(join(directory, key)); }
          catch (error) { if (error.code !== 'ENOENT') throw error; }
        },
        async list({ prefix, limit = Infinity }) {
          const names = await readdir(directory, { recursive: true });
          return { blobs: names.filter((key) => key.startsWith(prefix) && /\/\d{13}-[a-f0-9-]{36}$/.test(key)).slice(0, limit).map((key) => ({ key })) };
        },
      };
      server.httpServer?.once('listening', async () => {
        const address = server.httpServer.address();
        try {
          const token = (await readFile(join(root, 'tmp/ideas/share-token'), 'utf8')).trim();
          console.log(`灵感投票：http://127.0.0.1:${address.port}/ideas/?share=${token}`);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
          console.log('灵感投票入口：请使用已保存的分享链接');
        }
      });
      server.middlewares.use(async (incoming, outgoing, next) => {
        const pathname = new URL(incoming.url, 'http://localhost').pathname;
        if (!isIdeasPath(pathname)) return next();
        try {
          const request = new Request(`http://${incoming.headers.host}${incoming.url}`, { method: incoming.method, headers: incoming.headers, ...(!['GET', 'HEAD'].includes(incoming.method) ? { body: Readable.toWeb(incoming), duplex: 'half' } : {}) });
          let response = await ideasGate(request, env);
          if (!response && pathname.startsWith('/api/ideas')) {
            const { ideasRequest } = await import('./service.mjs');
            response = await ideasRequest({ request, env }, () => store);
          }
          if (!response) { outgoing.setHeader('X-Robots-Tag', 'noindex, nofollow, noimageindex'); return next(); }
          outgoing.statusCode = response.status;
          response.headers.forEach((value, key) => outgoing.setHeader(key, value));
          outgoing.end(new Uint8Array(await response.arrayBuffer()));
        } catch (error) { console.error(error); outgoing.statusCode = 500; outgoing.end('暂时无法完成请求'); }
      });
    },
  };
}
