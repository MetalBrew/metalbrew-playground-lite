import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import { packFiles, extractFiles } from '../../src/workspace/zip.js';

test('partial ZIP keeps nested files, empty directories and binary contents without extra siblings', () => {
  const files = new Map([
    ['one.txt', '你好'],
    ['dir/a.bin', Uint8Array.of(0, 255, 1)],
    ['dir/sub', null],
    ['dir2/b', 'skip'],
  ]);
  const bytes = packFiles({ files }, ['dir', 'one.txt', 'dir/a.bin']);
  const copy = new Map();
  const project = {
    occupied: (name) => copy.has(name),
    apply: (changes) => changes.forEach((v, k) => copy.set(k, v)),
  };
  extractFiles(project, bytes, 'out');
  assert.deepEqual([...copy.keys()].sort(), ['out/dir/a.bin', 'out/dir/sub', 'out/one.txt']);
  for (const [name, value] of copy) assert.deepEqual(files.get(name.slice(4)), value);
  assert.throws(() => extractFiles(project, bytes, 'out/dir/sub'), /exists/);
  assert.throws(() => packFiles({ files }, ['bad']), /missing/);
  files.set('dir/__proto__', 'invalid');
  assert.throws(() => packFiles({ files }, ['dir']), /Invalid ZIP path/);
});

test('rejects unsafe or unreadable ZIPs before writing any entries', () => {
  const project = { occupied: () => false, apply: () => assert.fail('Unexpected write') };
  const bytes = zipSync({ ok: strToU8('ok'), '../outside': strToU8('no') });
  assert.throws(() => extractFiles(project, bytes, 'out'), /Invalid ZIP path/);
  assert.throws(() => extractFiles(project, strToU8('invalid'), 'out'), /zip/i);
});

test('Shell zip and unzip round trip a folder, list it and refuse an overwrite', async () => {
  const { InMemoryFs } = await import('just-bash/browser');
  const { zip, unzip } = await import('../../src/create/zip-commands.js');
  const fs = new InMemoryFs();
  const ctx = { fs, cwd: '/workspace/test' };
  const input = Uint8Array.of(0, 2, 255);
  await fs.mkdir(ctx.cwd + '/src', { recursive: true });
  await fs.writeFile(ctx.cwd + '/src/file.bin', input);
  await zip(['-r', 'out.zip', 'src'], ctx);
  assert.equal((await unzip(['-l', 'out.zip'], ctx)).stdout, 'src/file.bin\n');
  await unzip(['out.zip', '-d', 'copy'], ctx);
  assert.deepEqual([...(await fs.readFileBuffer(ctx.cwd + '/copy/src/file.bin'))], [...input]);
  await assert.rejects(unzip(['out.zip'], ctx), /exists/);
});
