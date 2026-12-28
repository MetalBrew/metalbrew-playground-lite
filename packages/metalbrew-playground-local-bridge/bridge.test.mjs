import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const cli = fileURLToPath(new URL('./bridge.mjs', import.meta.url));

test('doctor is passive and updates preserve changes to either file', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'bridge-setup-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const env = { ...process.env, METALBREW_BRIDGE_HOME: home };
  const dir = join(home, 'host skills', 'playground');
  const run = async (file, command) =>
    JSON.parse((await promisify(execFile)(process.execPath, [file, command, dir], { env })).stdout);
  const initial = await run(cli, 'doctor');
  assert.equal(initial.service.reason, 'no-local-key');
  assert.equal(
    initial.version,
    JSON.parse(await readFile(new URL('./package.json', import.meta.url))).version,
  );
  assert.deepEqual(initial.skill.files, { 'bridge.mjs': 'missing', 'SKILL.md': 'missing' });
  assert.deepEqual(await readdir(home), []);
  const older = join(home, 'bridge.mjs');
  const oldSkill = join(home, 'SKILL.md');
  await writeFile(older, (await readFile(cli, 'utf8')) + '\n// Previous version\n');
  await writeFile(oldSkill, '<html>File unavailable</html>');
  await assert.rejects(run(older, 'install'), /Unexpected SKILL.md/);
  await writeFile(
    oldSkill,
    (await readFile(new URL('./SKILL.md', import.meta.url), 'utf8')) + '\nPrevious reference',
  );
  assert.equal((await run(older, 'install')).changed.length, 2);
  assert.deepEqual((await run(older, 'install')).changed, []);
  assert.equal((await run(cli, 'doctor')).skill.files['bridge.mjs'], 'updatable');
  await assert.rejects(run(cli, 'install'), /Existing file differs/);
  const skill = join(dir, 'SKILL.md');
  await writeFile(skill, 'My edits');
  assert.equal((await run(cli, 'doctor')).skill.files['SKILL.md'], 'modified');
  await assert.rejects(run(cli, 'update'), /modified/);
  assert.equal(await readFile(skill, 'utf8'), 'My edits');
  assert.deepEqual(await readFile(join(dir, 'bridge.mjs')), await readFile(older));
  await writeFile(skill, await readFile(oldSkill));
  assert.equal((await run(cli, 'update')).changed.length, 2);
  assert.deepEqual((await run(cli, 'doctor')).skill.files, {
    'bridge.mjs': 'matching',
    'SKILL.md': 'matching',
  });
  await rm(dir, { recursive: true });
  await mkdir(dir);
  await writeFile(skill, 'Unknown version');
  await assert.rejects(run(cli, 'update'), /different/);
  assert.deepEqual(await readdir(dir), ['SKILL.md']);
  await writeFile(join(dir, '.bridge-install.json'), 'invalid');
  assert.match((await run(cli, 'doctor')).skill.error, /Invalid install record/);
  await assert.rejects(run(cli, 'update'), /Invalid install record/);
});

test('installed CLI and MCP share the selected Lite tab', { timeout: 30000 }, async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'playground-'));
  let stop;
  t.after(async () => {
    try {
      await stop?.();
    } finally {
      await rm(home, { recursive: true, force: true, maxRetries: 5 });
    }
  });
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  const env = { ...process.env, METALBREW_BRIDGE_HOME: home, METALBREW_BRIDGE_PORT: String(port) };
  delete env.METALBREW_BRIDGE_AGENT;
  const run = async (file, ...args) =>
    JSON.parse((await promisify(execFile)(process.execPath, [file, ...args], { env })).stdout);
  const path = join(home, 'agent skills');
  const { mcp } = await run(cli, 'install', path);
  const command = (...args) => run(mcp[1], ...args);
  assert.deepEqual((await run(cli, 'install', path)).mcp, mcp);
  await writeFile(join(path, 'SKILL.md'), 'edited');
  await assert.rejects(run(cli, 'install', path), /Existing file differs/);
  const origin = 'https://playground.metalbrew.ai';
  function post(route, key, body = {}, from = origin) {
    const headers = { 'Content-Type': 'application/json' };
    if (from) headers.Origin = from;
    if (key) headers.Authorization = 'Bearer ' + key;
    return fetch('http://127.0.0.1:' + port + '/' + route, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
  }
  assert.deepEqual((await command('start')).tabs, []);
  stop = () => command('stop');
  assert.equal((await post('register', null, { version: 1 }, 'https://other.example')).status, 403);
  assert.equal((await post('status', null, {}, '')).status, 403);
  assert.equal((await post('next', 'unknown')).status, 401);
  const register = async (scene) => (await (await post('register', null, { version: 1, scene })).json()).key;
  const first = await register('A');
  const report = await command('doctor', path);
  assert.equal(report.service.state, 'running');
  assert.equal(report.service.protocol, report.protocol);
  assert.equal(report.service.connected, false);
  assert.deepEqual(
    report.service.tabs.map((tab) => tab.scene),
    ['A'],
  );
  assert.equal((await command('status')).connected, false);
  async function reply(key, expected, result, agent = 'Codex') {
    const job = await (await post('next', key)).json();
    assert.equal(job.tool, expected);
    assert.equal(job.agent, agent);
    assert.equal((await post('result', key, { id: job.id, result })).status, 200);
  }
  await assert.rejects(command('call', 'status'), /Report your Agent/);
  await assert.rejects(command('connect', '--agent', 'x'.repeat(49)), /Report your Agent/);
  const single = command('connect', '--agent', 'Codex');
  await reply(first, 'status', { project: 'A' });
  assert.deepEqual(await single, { project: 'A' });
  assert.equal((await command('doctor', path)).service.tabs[0].agent, 'Codex');
  await command('disconnect');
  const second = await register('B');
  const third = await register('C');
  await assert.rejects(command('connect', '--agent', 'Codex'), /valid tab ID/);
  const state = await command('status');
  assert.equal(state.connected, false);
  const connect = command('connect', '--agent', 'Codex', state.tabs[1].id);
  await reply(third, 'status', { project: 'C' });
  assert.deepEqual(await connect, { project: 'C' });

  // Collect both requests before replying, then complete them in reverse order.
  const reads = ['one', 'two'].map((path) => command('call', 'read_file', JSON.stringify({ path })));
  const a = await (await post('next', third)).json();
  const b = await (await post('next', third)).json();
  assert.notEqual(a.id, b.id);
  const mutation = command('call', 'scene_command', '{"action":"scatter","seed":42}');
  const next = post('next', third).then((r) => r.json());
  await post('result', third, { id: b.id, result: b.input.path });
  assert.equal((await post('result', third, { id: b.id, result: 'duplicate' })).status, 409);
  await post('result', third, { id: a.id, result: a.input.path });
  assert.deepEqual(await Promise.all(reads), ['one', 'two']);
  const change = await next;
  assert.equal(change.tool, 'scene_command');
  await post('result', third, { id: change.id, result: { deskSeed: 42 } });
  assert.deepEqual(await mutation, { deskSeed: 42 });

  const child = spawn(mcp[0], mcp.slice(1), { env });
  t.after(() => {
    child.kill();
  });
  const lines = [];
  child.stdout.on('data', (data) => lines.push(data));
  const done = new Promise((resolve) => child.once('exit', resolve));
  for (const [id, method, params] of [
    [1, 'initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'DeepSeek Harness' } }],
    [2, 'tools/list'],
    [3, 'tools/call', { name: 'playground', arguments: { tool: 'observe' } }],
  ])
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  await reply(third, 'observe', { images: [{ data: 'AA==', mimeType: 'image/png' }] }, 'DeepSeek Harness');
  assert.equal((await command('status')).tabs[1].agent, 'DeepSeek Harness');
  child.stdin.end();
  assert.equal(await done, 0);
  const results = Buffer.concat(lines)
    .toString()
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line).result);
  assert.equal(results[0].protocolVersion, '2025-06-18');
  assert.equal(results[1].tools[0].name, 'playground');
  assert.equal(results[2].content[1].type, 'image');
  const pending = assert.rejects(command('call', 'ask_user'), /Disconnected/);
  assert.equal((await (await post('next', third)).json()).tool, 'ask_user');
  await post('leave', third);
  await pending;
  await assert.rejects(command('call', 'push'), /Disconnected/);
  const refreshed = await register('C');
  const after = await command('status');
  assert.equal(after.connected, false);
  assert.notEqual(after.tabs[1].id, state.tabs[1].id);
  await assert.rejects(command('call', 'status'), /Disconnected/);
  const restored = command('connect', '--agent', 'Codex', after.tabs[1].id);
  await reply(refreshed, 'status', { project: 'C' });
  assert.deepEqual(await restored, { project: 'C' });
  await command('disconnect');
  assert.equal((await command('status')).connected, false);
  await post('leave', second);
});
