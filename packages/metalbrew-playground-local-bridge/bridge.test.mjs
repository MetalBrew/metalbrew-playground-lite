import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const cli = fileURLToPath(new URL('./bridge.mjs', import.meta.url));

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
  await command('disconnect');
  const second = await register('B');
  const third = await register('C');
  await assert.rejects(command('connect', '--agent', 'Codex'), /Ask the user/);
  const state = await command('status');
  assert.equal(state.connected, false);
  const connect = command('connect', '--agent', 'Codex', state.tabs[1].id);
  await reply(third, 'status', { project: 'C' });
  assert.deepEqual(await connect, { project: 'C' });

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
  await post('leave', second);
});
