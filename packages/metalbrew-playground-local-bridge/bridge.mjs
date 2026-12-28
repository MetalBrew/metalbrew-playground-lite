#!/usr/bin/env node
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const name = 'metalbrew-playground-local-bridge';
const version = '1.2.0';
const protocol = 1;
const file = fileURLToPath(import.meta.url);
const home = process.env.METALBREW_BRIDGE_HOME || join(homedir(), '.' + name);
const secret = join(home, 'key');
const port = Number(process.env.METALBREW_BRIDGE_PORT || 17321);
const address = '127.0.0.1:' + port;
const site = 'https://playground.metalbrew.ai';
const token = () => randomBytes(32).toString('hex');

const limit = 96 * 1024 * 1024;
function parallel(tool, input) {
  return (
    ['status', 'scenes', 'tools', 'inspect_environment', 'read_file', 'pull'].includes(tool) ||
    (tool === 'simulation' && input?.action === 'inspect') ||
    (tool === 'observe' && !input?.save)
  );
}
const json = (res, data, status = 200) => {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
};

function serve(dev) {
  if (dev && !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(dev)) throw Error('Invalid dev origin');
  const key = token();
  const tabs = new Map();
  let selected,
    disconnected = false;
  function list() {
    return [...tabs.values()].map(({ id, origin, scene, agent }) => ({
      agent,
      id,
      origin,
      scene,
      connected: id === selected,
    }));
  }
  function close(page) {
    if (!page) return;
    for (const job of page.jobs.values())
      json(job.res, { error: 'Disconnected. Check results before retrying.' }, 409);
    page.jobs.clear();
    if (page.poll) json(page.poll, { disconnected: true });
    tabs.delete(page.id);
    if (selected === page.id) {
      selected = undefined;
      disconnected = true;
    }
  }
  function dispatch(page) {
    if (!page.poll) return;
    // A mutation waits for earlier reads and blocks subsequent requests.
    let running = 0;
    for (const job of page.jobs.values()) {
      if (job.sent) {
        if (!job.parallel || ++running === 4) return;
        continue;
      }
      if (running && !job.parallel) return;
      job.sent = true;
      json(page.poll, job.request);
      page.poll = undefined;
      return;
    }
  }
  const server = createServer(async (req, res) => {
    const origin = req.headers.origin;
    const reject = (message, status = 403) => json(res, { error: message }, status);
    if (req.headers.host !== address) return reject('Host denied');
    if (origin) {
      if (origin !== site && origin !== dev) return reject('Origin denied');
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization');
      res.setHeader('Access-Control-Allow-Methods', 'POST');
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
      if (req.method === 'OPTIONS') return res.writeHead(204).end();
    }
    if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json')
      return reject('JSON POST required', 400);
    const auth = req.headers.authorization;
    if (!origin && auth !== 'Bearer ' + key) return reject('Run start from the owning account');
    const page =
      origin && [...tabs.values()].find((tab) => tab.origin === origin && auth === 'Bearer ' + tab.key);
    if (origin && req.url !== '/register' && !page) return reject('Session expired', 401);
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > limit) return reject('Transfer exceeds 96 MiB encoded', 413);
        chunks.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString());
      if (!origin) {
        if (req.url === '/status')
          return json(res, { name, version, protocol, dev, connected: !!selected, tabs: list() });
        if (req.url === '/stop') {
          for (const tab of tabs.values()) close(tab);
          json(res, { stopped: true });
          server.close();
          return;
        }
        if (req.url === '/disconnect' || (req.url === '/call' && body.tool === 'disconnect')) {
          close(tabs.get(selected));
          const result = { disconnected: true };
          return json(res, req.url === '/call' ? { result } : result);
        }
        if (req.url !== '/call' || typeof body.tool !== 'string') return reject('Invalid call', 400);
        if (body.tool === 'tabs') return json(res, { result: list() });
        if (disconnected && body.tool !== 'connect')
          return reject('Disconnected. Use connect to select a tab.', 409);
        const target = body.tool === 'connect' && body.input?.id ? body.input.id : selected;
        const tab = target ? tabs.get(target) : tabs.size === 1 && tabs.values().next().value;
        if (!tab)
          return reject(
            tabs.size
              ? 'A valid tab ID is required. Available tabs: ' + JSON.stringify(list())
              : 'Enable local-bridge in Playground Settings → General and wait for the tab to appear.',
            409,
          );
        if (selected && selected !== tab.id) return reject('Disconnect the active tab first', 409);
        if (tab.jobs.size >= 16) return reject('Bridge queue full', 429);
        const agent = body.agent ?? (body.tool === 'connect' ? body.input?.agent : tab.agent);
        if (typeof agent !== 'string' || !/^[^\p{C}<>]{1,48}$/u.test(agent.trim()))
          return reject('Report your Agent name with connect --agent "Codex" or METALBREW_BRIDGE_AGENT', 400);
        tab.agent = agent.trim();
        disconnected = false;
        selected = tab.id;
        const id = randomUUID();
        const job = {
          parallel: parallel(body.tool, body.input),
          res,
          request: {
            id,
            agent: tab.agent,
            tool: body.tool === 'connect' ? 'status' : body.tool,
            input: body.input ?? {},
          },
        };
        tab.jobs.set(id, job);
        const timer = setTimeout(() => {
          if (tab.jobs.has(id)) close(tab);
        }, 300000);
        res.once('close', () => {
          if (!res.writableEnded && job.sent && job.parallel && tab.jobs.has(id)) return;
          clearTimeout(timer);
          if (!tab.jobs.has(id) || res.writableEnded) return;
          if (job.sent) return close(tab);
          tab.jobs.delete(id);
          dispatch(tab);
        });
        dispatch(tab);
        return;
      }
      if (req.url === '/register') {
        if (body.version !== protocol) return reject('Version mismatch', 426);
        const tab = {
          id: randomUUID().slice(0, 8),
          origin,
          key: token(),
          jobs: new Map(),
          last: Date.now(),
          scene: body.scene,
        };
        tabs.set(tab.id, tab);
        return json(res, { key: tab.key });
      }
      if (!tabs.has(page.id)) return reject('Session expired', 401);
      page.last = Date.now();
      page.scene = body.scene;
      if (req.url === '/leave') {
        close(page);
        return json(res, {});
      }
      if (req.url === '/result') {
        const job = page.jobs.get(body.id);
        if (!job?.sent) return reject('Stale response', 409);
        page.jobs.delete(body.id);
        json(job.res, body.error ? { error: body.error } : { result: body.result }, body.error ? 422 : 200);
        dispatch(page);
        return json(res, {});
      }
      if (req.url !== '/next' || page.poll) return reject('Invalid poll', 409);
      page.poll = res;
      const timer = setTimeout(() => json(res, {}), 15000);
      res.once('close', () => {
        clearTimeout(timer);
        if (page.poll === res) {
          page.poll = undefined;
          if (!res.writableEnded) close(page);
        }
      });
      dispatch(page);
    } catch (error) {
      reject(error.message, 400);
    }
  });
  server.listen(port, '127.0.0.1', () => {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    writeFileSync(secret, key, { mode: 0o600 });
  });
  const watchdog = setInterval(() => {
    for (const tab of tabs.values()) if (!tab.jobs.size && Date.now() - tab.last > 45000) close(tab);
  }, 5000);
  server.on('close', () => clearInterval(watchdog));
}

async function request(route, body = {}, signal) {
  const response = await fetch('http://' + address + '/' + route, {
    method: 'POST',
    redirect: 'error',
    signal: signal ?? AbortSignal.timeout(route === 'call' ? 310000 : 3000),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + readFileSync(secret, 'utf8') },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error);
  return data;
}

async function start(dev) {
  try {
    const status = await request('status');
    if (dev && status.dev !== dev) throw Error('Stop the existing bridge before changing dev origin');
    return status;
  } catch (error) {
    if (error.code !== 'ENOENT' && error.cause?.code !== 'ECONNREFUSED') throw error;
  }
  const child = spawn(process.execPath, [file, 'serve', ...(dev ? [dev] : [])], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    cwd: homedir(),
  });
  child.unref();
  for (let i = 0; i < 40; i++) {
    await delay(100);
    try {
      return await request('status');
    } catch (error) {
      if (i === 39) throw error;
    }
  }
}

async function call(tool, input, agent = process.env.METALBREW_BRIDGE_AGENT, signal) {
  return (await request('call', { tool, input, agent }, signal)).result;
}

const definition = {
  name: 'playground',
  description:
    'MetalBrew Playground Lite. tabs lists enabled tabs without selecting one. connect accepts a tab id and uses the display name from agent or clientInfo. After a page refresh, reconnect using the new tab id. Release your tab with disconnect at session end. tools exposes live schemas including scene_command when available. observe captures SIM frames. status returns the active project and backend, scenes lists examples and open_scene switches by id.',
  inputSchema: {
    type: 'object',
    properties: {
      tool: { type: 'string' },
      input: { type: 'object' },
      agent: { type: 'string', minLength: 1, maxLength: 48 },
    },
    required: ['tool'],
    additionalProperties: false,
  },
};

async function mcp() {
  let client;
  const active = new Map();
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const write = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
  for await (const line of lines) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      write({ id: null, error: { code: -32700, message: 'Parse error' } });
      continue;
    }
    const { id, method, params } = message ?? {};
    if (method === 'notifications/cancelled') active.get(params?.requestId)?.abort();
    if (id === undefined) continue;
    const reply = (result) => write({ id, result });
    if (method === 'initialize') {
      client = process.env.METALBREW_BRIDGE_AGENT || params?.clientInfo?.title || params?.clientInfo?.name;
      const supported = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
      reply({
        protocolVersion: supported.includes(params?.protocolVersion) ? params.protocolVersion : supported[0],
        capabilities: { tools: {} },
        serverInfo: { name, version },
      });
    } else if (method === 'ping') reply({});
    else if (method === 'tools/list') reply({ tools: [definition] });
    else if (
      method === 'tools/call' &&
      params?.name === definition.name &&
      typeof params.arguments?.tool === 'string'
    ) {
      const controller = new AbortController();
      active.set(id, controller);
      const { tool, input, agent = client } = params.arguments;
      void call(tool, input, agent, controller.signal)
        .then((value) => {
          const { images = [], ...rest } = value ?? {};
          const text = JSON.stringify(images.length ? rest : (value ?? null));
          reply({
            content: [
              { type: 'text', text },
              ...images.map(({ data, mimeType }) => ({ type: 'image', data, mimeType })),
            ],
          });
        })
        .catch((error) => {
          if (!controller.signal.aborted)
            reply({ isError: true, content: [{ type: 'text', text: error.message }] });
        })
        .finally(() => active.delete(id));
    } else
      write({
        id,
        error: { code: method === 'tools/call' ? -32602 : -32601, message: 'Unsupported request' },
      });
  }
}

const files = ['bridge.mjs', 'SKILL.md'];
const receipt = '.bridge-install.json';
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

function inspect(dir) {
  const record = join(dir, receipt);
  const recordStat = lstatSync(record, { throwIfNoEntry: false });
  let saved;
  if (recordStat) {
    try {
      if (recordStat.isFile()) saved = JSON.parse(readFileSync(record, 'utf8'));
    } catch {}
    if (!saved?.version || !files.every((item) => /^[a-f0-9]{64}$/.test(saved.hashes?.[item])))
      return { dir, error: 'Invalid install record: ' + record };
  }
  const states = {};
  for (const item of files) {
    const path = join(dir, item);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) states[item] = 'missing';
    else if (!stat.isFile()) states[item] = 'external';
    else {
      const hash = digest(readFileSync(path));
      const source = join(dirname(file), item);
      if (saved && saved.hashes[item] !== hash) states[item] = 'modified';
      else if (existsSync(source) && digest(readFileSync(source)) === hash) states[item] = 'matching';
      else states[item] = saved ? 'updatable' : 'different';
    }
  }
  return { dir, version: saved?.version, files: states };
}

function install(skill, update) {
  if (skill.error) throw Error(skill.error);
  const { dir, files: states } = skill;
  const pending = files.filter((item) => states[item] !== 'matching');
  const conflict = pending.find(
    (item) => states[item] !== 'missing' && !(update && states[item] === 'updatable'),
  );
  if (conflict) throw Error('Existing file differs: ' + join(dir, conflict) + ' (' + states[conflict] + ')');
  if (pending.length || !skill.version) {
    const source = Object.fromEntries(files.map((item) => [item, readFileSync(join(dirname(file), item))]));
    if (!source['SKILL.md'].toString().replaceAll('\r\n', '\n').startsWith(`---\nname: ${name}\n`))
      throw Error('Unexpected SKILL.md for ' + name);
    const hashes = Object.fromEntries(files.map((item) => [item, digest(source[item])]));
    source[receipt] = JSON.stringify({ version, hashes });
    mkdirSync(dir, { recursive: true });
    for (const item of [...pending, receipt]) {
      const path = join(dir, item);
      if (states[item] === 'missing' || (item === receipt && !skill.version))
        writeFileSync(path, source[item], { flag: 'wx' });
      else {
        const temp = path + '.' + randomUUID();
        writeFileSync(temp, source[item], { flag: 'wx' });
        renameSync(temp, path);
      }
    }
  }
  return { skill: dir, version, changed: pending, mcp: [process.execPath, join(dir, 'bridge.mjs'), 'mcp'] };
}

async function doctor(skill) {
  // Only /status is passive. A tool call could select the only registered tab.
  let service;
  try {
    const { name: owner, ...status } = await request('status');
    if (owner !== name) throw Error('Unexpected service');
    service = { state: 'running', ...status };
  } catch (error) {
    const code = error.cause?.code ?? error.code;
    service = { state: 'unavailable', reason: code === 'ENOENT' ? 'no-local-key' : (code ?? error.message) };
  }
  return {
    node: process.versions.node,
    supportedNode: Number(process.versions.node.split('.')[0]) >= 22,
    platform: process.platform,
    version,
    protocol,
    address,
    skill,
    service,
  };
}

async function main([command, a, b, c]) {
  if (command === 'serve') return serve(a);
  if (command === 'mcp') {
    await start();
    return mcp();
  }
  if (command === 'connect') {
    const agent = a === '--agent' ? b : process.env.METALBREW_BRIDGE_AGENT;
    if (!agent) throw Error('Use connect --agent "Your Agent name" [tab-id]');
    await start();
    for (let i = 0; i < 30 && !(await request('status')).tabs.length; i++) await delay(400);
    return call('connect', { id: a === '--agent' ? c : a }, agent);
  }
  if (command === 'start') return start(a);
  if (['status', 'stop', 'disconnect'].includes(command)) return request(command);
  if (['doctor', 'install', 'update'].includes(command)) {
    const dir = resolve(a || join(homedir(), '.agents', 'skills', name));
    const skill = inspect(dir);
    return command === 'doctor' ? doctor(skill) : install(skill, command === 'update');
  }
  if (command === 'call' && a) {
    const input = JSON.parse(b === '-' ? readFileSync(0, 'utf8') : b || '{}');
    const result = await call(a, input);
    if (c && result?.images?.length) {
      writeFileSync(c, Buffer.from(result.images[0].data, 'base64'), { flag: 'wx' });
      return { ...result, images: result.images.length, saved: c };
    }
    return result;
  }
  if ((command === 'export' && a) || (command === 'pull' && a && b)) {
    const out = command === 'pull' ? b : a;
    if (existsSync(out)) throw Error('Destination exists: ' + out);
    const data = await call(command, command === 'pull' ? { path: a } : {});
    const bytes = Buffer.from(data.base64, 'base64');
    writeFileSync(out, bytes, { flag: 'wx' });
    return { path: resolve(out), bytes: bytes.length };
  }
  if (command === 'push' && a && b) {
    const base64 = readFileSync(a).toString('base64');
    return call('push', { path: b, base64, binary: c === '--binary' });
  }
  return 'doctor|install|update [skill-dir] | start [dev-origin] | connect --agent NAME [tab-id] | status | call TOOL [JSON|-] [image-out] | pull REMOTE LOCAL | push LOCAL REMOTE [--binary] | export FILE.zip | disconnect | stop | mcp';
}
try {
  const result = await main(process.argv.slice(2));
  if (result !== undefined) console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(
    error.code === 'ENOENT' && error.path === secret ? 'Run bridge.mjs start first' : error.message,
  );
  process.exitCode = 1;
}
