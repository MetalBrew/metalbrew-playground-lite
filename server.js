import { serviceMessages } from './resources/edgeone/messages.mjs';
import { networkInterfaces } from 'node:os';
import { existsSync, readFileSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';

const secret = () => randomBytes(24).toString('base64url');
const matches = (a, b) =>
  typeof a === 'string' &&
  typeof b === 'string' &&
  a.length === b.length &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b));
const send = (socket, message) => {
  if (socket?.readyState === 1) socket.send(JSON.stringify(message));
};

class Rooms {
  constructor() {
    this.rooms = new Map();
  }

  create(errors) {
    if (this.rooms.size >= 128) throw new Error(errors.phoneBusy);
    const room = {
      id: randomBytes(9).toString('base64url'),
      ownerToken: secret(),
      phoneToken: secret(),
      expiresAt: Date.now() + 300000,
      peers: new Map(),
    };
    this.rooms.set(room.id, room);
    this.expire(room, 300000);
    return {
      id: room.id,
      ownerToken: room.ownerToken,
      phoneToken: room.phoneToken,
      expiresAt: room.expiresAt,
    };
  }

  attach(socket, message) {
    const room = this.rooms.get(message.room);
    const role = message.role;
    if (!room || Date.now() > room.expiresAt || !['desktop', 'phone'].includes(role) || room.peers.has(role))
      throw new Error(socket.messages.phoneInvalid);
    const expected = role === 'desktop' ? room.ownerToken : room.phoneToken;
    if (!matches(message.token, expected)) throw new Error(socket.messages.credential);
    room.peers.set(role, socket);
    if (role === 'phone') room.phoneToken = null;
    socket.room = room;
    socket.role = role;
    send(socket, { type: 'joined', peer: room.peers.size === 2 });
    if (room.peers.size === 2) {
      this.expire(room, 8 * 60 * 60 * 1000);
      for (const peer of room.peers.values()) if (peer !== socket) send(peer, { type: 'peer-joined' });
    }
  }

  expire(room, duration) {
    clearTimeout(room.timer);
    room.expiresAt = Date.now() + duration;
    room.timer = setTimeout(() => this.remove(room.id, 'phoneExpired'), duration).unref();
  }

  forward(socket, message) {
    if (message.type !== 'signal' || !socket.room) return;
    for (const peer of socket.room.peers.values())
      if (peer !== socket)
        send(peer, { type: 'signal', description: message.description, candidate: message.candidate });
  }

  remove(id, reason = 'phoneEnded') {
    const room = this.rooms.get(id);
    if (!room) return;
    clearTimeout(room.timer);
    this.rooms.delete(id);
    for (const peer of room.peers.values()) {
      peer.room = null;
      send(peer, { type: 'ended', reason: peer.messages[reason] });
      peer.close(1000);
    }
  }

  close() {
    for (const id of this.rooms.keys()) this.remove(id);
  }
}

import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';

export function createSignalingServer({ origin, allowedOrigins = [origin], port = 5175 }) {
  const rooms = new Rooms();
  const allowed = new Set(allowedOrigins);
  const respond = (response, status, value) => {
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(value));
  };
  const server = createServer((request, response) => {
    const errors = serviceMessages(request.headers['x-playground-language']);
    if (request.headers.origin && !allowed.has(request.headers.origin)) {
      respond(response, 403, { error: errors.crossSite });
      return;
    }
    if (request.method === 'GET' && request.url === '/api/phone/config') {
      respond(response, 200, { origin, version: 1 });
      return;
    }
    if (request.method === 'POST' && request.url === '/api/phone/rooms') {
      try {
        respond(response, 201, rooms.create(errors));
      } catch (error) {
        respond(response, 503, { error: error.message });
      }
      return;
    }
    respond(response, 404, { error: errors.phoneRoute });
  });
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 65536, perMessageDeflate: false });
  server.on('upgrade', (request, socket, head) => {
    if (request.url !== '/api/phone/signal' || !allowed.has(request.headers.origin)) {
      socket.destroy();
      return;
    }
    sockets.handleUpgrade(request, socket, head, (peer) => sockets.emit('connection', peer));
  });
  sockets.on('connection', (socket) => {
    socket.messages = serviceMessages();
    const deadline = setTimeout(() => socket.close(1008, socket.messages.phoneTimeout), 5000);
    socket.on('error', () => {});
    socket.on('message', (bytes, binary) => {
      try {
        if (binary || socket.bufferedAmount > 131072) throw new Error(socket.messages.messageInvalid);
        const message = JSON.parse(bytes.toString());
        if (!socket.room) {
          socket.messages = serviceMessages(message.locale);
          if (message.type !== 'join') throw new Error(socket.messages.joinFirst);
          rooms.attach(socket, message);
          clearTimeout(deadline);
        } else rooms.forward(socket, message);
      } catch (error) {
        socket.send(JSON.stringify({ type: 'error', reason: error.message }));
        socket.close(1008);
      }
    });
    socket.on('close', () => {
      clearTimeout(deadline);
      if (socket.room) rooms.remove(socket.room.id);
    });
  });
  return {
    listen() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', resolve);
      });
    },
    close() {
      rooms.close();
      sockets.close();
      server.close();
    },
  };
}

async function develop() {
  const { createServer: createViteServer } = await import('vite');
  const root = dirname(fileURLToPath(import.meta.url));
  const wifi = Object.entries(networkInterfaces())
    .find(([name]) => /^(wl|wi)/.test(name))?.[1]
    .find((entry) => entry.family === 'IPv4' && !entry.internal)?.address;
  const address = process.env.PHONE_HOST || wifi;
  if (!address) throw new Error('未发现 Wi-Fi IPv4 地址，请通过 PHONE_HOST 指定');
  const port = Number(process.env.PHONE_HTTPS_PORT || 5174);
  const origin = process.env.PHONE_ORIGIN || `https://${address}:${port}`;
  const certificates = resolve(root, 'tmp/phone/certificates');
  mkdirSync(certificates, { recursive: true, mode: 0o700 });
  const openssl = (...args) => execFileSync('openssl', args, { cwd: certificates, stdio: 'inherit' });
  if (!existsSync(resolve(certificates, 'ca.key'))) {
    openssl(
      'req',
      '-x509',
      '-newkey',
      'rsa:3072',
      '-nodes',
      '-sha256',
      '-days',
      '90',
      '-keyout',
      'ca.key',
      '-out',
      'ca.crt',
      '-subj',
      '/CN=MetalBrew Lite Temporary Test CA',
      '-addext',
      'basicConstraints=critical,CA:TRUE,pathlen:0',
      '-addext',
      'keyUsage=critical,keyCertSign,cRLSign',
    );
  }
  openssl(
    'req',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-keyout',
    'server.key',
    '-out',
    'server.csr',
    '-subj',
    `/CN=${address}`,
  );
  writeFileSync(
    resolve(certificates, 'server.ext'),
    [
      'basicConstraints=critical,CA:FALSE',
      'keyUsage=critical,digitalSignature,keyEncipherment',
      'extendedKeyUsage=serverAuth',
      `subjectAltName=IP:${address},IP:127.0.0.1,DNS:localhost`,
      '',
    ].join('\n'),
  );
  openssl(
    'x509',
    '-req',
    '-in',
    'server.csr',
    '-CA',
    'ca.crt',
    '-CAkey',
    'ca.key',
    '-CAcreateserial',
    '-out',
    'server.crt',
    '-days',
    '30',
    '-sha256',
    '-extfile',
    'server.ext',
  );
  openssl('x509', '-in', 'ca.crt', '-outform', 'DER', '-out', 'metalbrew-lite-test-ca.cer');
  for (const name of ['ca.key', 'server.key']) chmodSync(resolve(certificates, name), 0o600);
  const signalPort = Number(process.env.PHONE_SIGNAL_PORT || 5175);
  const service = createSignalingServer({
    origin,
    port: signalPort,
    allowedOrigins: [
      origin,
      `https://localhost:${port}`,
      `https://127.0.0.1:${port}`,
      `http://${address}:5173`,
      'http://localhost:5173',
      'http://127.0.0.1:5173',
    ],
  });
  await service.listen();
  const vite = await createViteServer({
    root,
    server: {
      host: '0.0.0.0',
      port,
      strictPort: true,
      https: {
        cert: readFileSync(resolve(certificates, 'server.crt')),
        key: readFileSync(resolve(certificates, 'server.key')),
      },
      proxy: { '/api/phone': { target: `http://127.0.0.1:${signalPort}`, ws: true } },
      fs: { deny: ['.env', '.env.*', '**/*.{crt,cer,pem,key,csr,srl,ext}', '**/tmp/**', '**/.git/**'] },
    },
  });
  await vite.listen();
  console.log(`手机遥操入口：${origin}，手机页面：${origin}/phone/`);
  console.log(`仅分发 CA 证书：${resolve(certificates, 'metalbrew-lite-test-ca.cer')}`);
  const stop = async () => {
    service.close();
    await vite.close();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--phone')) await develop();
  else {
    const origin = process.env.PHONE_ORIGIN;
    if (!origin) throw new Error('请通过 PHONE_ORIGIN 配置手机页面的 HTTPS 地址');
    const service = createSignalingServer({
      origin,
      allowedOrigins: [origin, ...(process.env.PHONE_ALLOWED_ORIGINS || '').split(',').filter(Boolean)],
      port: Number(process.env.PHONE_SIGNAL_PORT || 5175),
    });
    await service.listen();
    console.log('手机配对服务已启动');
    process.once('SIGINT', () => service.close());
    process.once('SIGTERM', () => service.close());
  }
}
