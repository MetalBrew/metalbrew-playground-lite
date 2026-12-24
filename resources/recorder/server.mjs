import { createServer } from 'vite';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const secure = process.argv.includes('--https');
const index = process.argv.indexOf('--port');
const port = index < 0 ? 5176 : Number(process.argv[index + 1]);
const certificates = resolve(root, 'tmp/phone/certificates');
const https = secure
  ? {
      cert: readFileSync(process.env.RECORDER_CERT || resolve(certificates, 'server.crt')),
      key: readFileSync(process.env.RECORDER_KEY || resolve(certificates, 'server.key')),
    }
  : undefined;
const server = await createServer({
  root,
  mode: 'recorder',
  server: { host: '0.0.0.0', port, strictPort: true, https },
});
await server.listen();
console.log(`XR 录制工具：${secure ? 'https' : 'http'}://localhost:${port}/resources/recorder/`);
server.printUrls();
process.once('SIGINT', () => void server.close());
process.once('SIGTERM', () => void server.close());
