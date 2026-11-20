import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { shareOrigin } from './share-origin.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const file = `${root}tmp/ideas/share-token`;
let token;
if (process.argv.includes('--rotate')) {
  token = randomBytes(32).toString('hex');
  await mkdir(`${root}tmp/ideas`, { recursive: true });
  await writeFile(file, token, { mode: 0o600 });
  await writeFile(`${root}resources/ideas/share.json`, JSON.stringify({ hash: createHash('sha256').update(token).digest('hex') }) + '\n');
} else {
  token = (await readFile(file, 'utf8')).trim();
  const { hash } = JSON.parse(await readFile(`${root}resources/ideas/share.json`, 'utf8'));
  if (createHash('sha256').update(token).digest('hex') !== hash) throw new Error('本地分享口令与当前校验值不匹配');
}
const origin = process.argv.slice(2).find((v) => !v.startsWith('--')) || shareOrigin;
const url = new URL('/ideas/', origin);
url.searchParams.set('share', token);
console.log(url.href);
