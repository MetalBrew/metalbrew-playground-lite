import assert from 'node:assert/strict';
import test from 'node:test';
import { tool } from 'ai';
import { z } from 'zod/mini';
import { runLoop } from '../../src/create/engine.js';
import { imageWindow } from '../../src/create/media.js';
import { createTrace } from '../../src/create/debug.js';
import { transportStatus } from '../../src/authoring/model-transport.js';

const config = {
  baseUrl: 'https://nowcoding.ai/v1',
  model: 'gpt-test',
  apiKey: 'test-only',
  protocol: 'responses',
  storeResponses: true,
};
function events(action, probe = false) {
  const response = {
    id: action ? 'resp_1' : 'resp_2',
    created_at: 1,
    model: config.model,
    status: 'completed',
    usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 },
  };
  const item = action
    ? {
        type: 'function_call',
        status: 'completed',
        id: 'fc_1',
        call_id: 'call_1',
        name: probe ? 'check_connection' : 'python',
        arguments: probe ? '{"color":"red"}' : '{"code":"print(1)"}',
      }
    : {
        type: 'message',
        status: 'completed',
        id: 'msg_1',
        role: 'assistant',
        content: [{ type: 'output_text', text: 'OK', annotations: [] }],
      };
  return [
    { type: 'response.created', response },
    {
      type: 'response.output_item.added',
      output_index: 0,
      item: action ? { ...item, arguments: '' } : { ...item, content: [] },
    },
    action
      ? {
          type: 'response.function_call_arguments.delta',
          item_id: item.id,
          output_index: 0,
          delta: item.arguments,
        }
      : {
          type: 'response.output_text.delta',
          item_id: item.id,
          output_index: 0,
          delta: 'OK',
          content_index: 0,
        },
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response: { ...response, output: [item] } },
  ];
}
function stream(action, probe) {
  return new Response(
    events(action, probe)
      .map((e) => 'data: ' + JSON.stringify(e) + '\n\n')
      .join(''),
    { headers: { 'content-type': 'text/event-stream' } },
  );
}
function loop(configOverride = config) {
  const item = { answer: '', notes: [], debug: createTrace([]) };
  let calls = 0;
  const run = () =>
    runLoop({
      item,
      config: configOverride,
      signal: new AbortController().signal,
      instructions: 'Use Python',
      prompt: [{ role: 'user', content: 'task' }],
      tools: { python: tool({ inputSchema: z.object({ code: z.string() }) }) },
      async execute() {
        calls++;
        return { value: 'result', content: [] };
      },
      usage() {},
      text(d) {
        item.answer += d;
      },
    });
  return { item, run, calls: () => calls };
}

for (const rejected of [false, true])
  test('Responses HTTP sends new tool results once, rejected=' + rejected, async (t) => {
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (_, init) => {
      const body = JSON.parse(init.body);
      requests.push(body);
      if (rejected && body.previous_response_id)
        return Response.json(
          { error: { code: 'previous_response_not_found', message: 'Previous response not found' } },
          { status: 400 },
        );
      return stream(requests.length === 1);
    });
    const task = loop();
    if (rejected) await assert.rejects(task.run(), /Previous response not found/);
    else await task.run();
    assert.equal(task.calls(), 1);
    assert.equal(requests.length, 2);
    assert.equal(requests[1].previous_response_id, 'resp_1');
    assert.deepEqual(
      requests[1].input.map((i) => i.type),
      ['function_call_output'],
    );
    assert.deepEqual(requests[0].input[0], { role: 'developer', content: 'Use Python' });
    assert(requests.every((r) => !('instructions' in r)));
    assert.equal(requests[1].input.at(-1).output, 'result');
    assert.equal(task.item.answer, rejected ? '' : 'OK');
    assert.equal(transportStatus(config).incremental, !rejected);
  });
test('Responses WS keeps a connection, forwards deltas, closes after the task and never retries live output', async (t) => {
  const requests = [];
  let fail = false,
    closed = 0;
  const provider = { ...config, protocol: '', endpoints: ['anthropic', 'openai'] };
  globalThis.location = new URL('https://playground.metalbrew.ai/');
  t.after(() => delete globalThis.location);
  t.mock.method(globalThis, 'fetch', async () => {
    throw Error('Unexpected fallback');
  });
  const Native = globalThis.WebSocket;
  t.after(() => (globalThis.WebSocket = Native));
  globalThis.WebSocket = class {
    readyState = 1;
    constructor(url, protocols) {
      assert.equal(url, 'wss://nowcoding.ai/v1/responses');
      assert.deepEqual(protocols, ['responses', 'realtime', 'openai-insecure-api-key.' + config.apiKey]);
      queueMicrotask(() => this.onopen());
    }
    send(message) {
      const data = JSON.parse(message);
      assert(!message.includes(config.apiKey));
      requests.push(data);
      queueMicrotask(() => {
        for (const e of events(fail || requests.length === 1)) {
          if (fail && e.type === 'response.completed') return this.close();
          this.onmessage({ data: JSON.stringify(e) });
        }
      });
    }
    close() {
      if (this.readyState === 1) {
        this.readyState = 3;
        closed++;
        this.onclose?.();
      }
    }
  };
  const task = loop(provider);
  await task.run();
  assert.equal(task.calls(), 1);
  assert.equal(requests[0].type, 'response.create');
  assert.deepEqual(requests[0].input[0], { role: 'developer', content: 'Use Python' });
  assert(requests.every((r) => !('instructions' in r)));
  assert.deepEqual(
    requests.map((request) => request.store),
    [false, false],
  );
  assert.deepEqual(
    requests[1].input.map((item) => item.type ?? item.role),
    ['function_call_output'],
  );
  assert(!JSON.stringify(task.item.debug.events).includes(config.apiKey));
  assert(!('stream' in requests[0]));
  assert.equal(requests[1].previous_response_id, 'resp_1');
  assert.equal(transportStatus(provider).mode, 'responses-ws');
  assert.equal(closed, 1);
  fail = true;
  const broken = loop(provider);
  await assert.rejects(broken.run());
  assert.equal(requests.length, 3);
  assert(broken.calls() <= 1);
});
test('RUA batches images by visual cost, preserving references and recent actions', () => {
  const file = { type: 'file', data: new Uint8Array(2), mediaType: 'image/jpeg', width: 768, height: 432 };
  const ref = { role: 'user', layer: 'task', content: [file] };
  const images = Array.from({ length: 64 }, (_, i) => ({
    role: 'user',
    content: [
      { type: 'text', text: 'frame', caption: String(i) },
      { ...file, observation: true, action: 'A' + Math.floor(i / 2), filename: String(i) },
    ],
  }));
  const messages = [ref, ...images];
  assert.equal(imageWindow(messages.slice(0, 39)), undefined);
  assert.equal(imageWindow(messages, { stable: false }), undefined);
  const expensive = { visualCost: () => 5000 };
  assert.equal(imageWindow(messages.slice(0, 24), expensive), undefined); // reference + 23
  assert.equal(imageWindow(messages.slice(0, 25), expensive).messages.length, 1 + 8);
  const win = imageWindow(messages);
  assert.equal(win.messages[0], ref);
  assert.equal(win.archived, 50);
  assert.equal(win.messages[1], images[50]);
  assert.equal(win.messages.at(-1), images.at(-1));
  assert.equal(imageWindow(win.messages), undefined);
  assert.ok(imageWindow(win.messages, { meta: { max_images: 10 } }).messages.length <= 10);
});

test('WS loss before output does not replay the action or resend over HTTP', async (t) => {
  const Native = globalThis.WebSocket;
  globalThis.location = new URL('http://localhost:5173');
  t.after(() => {
    delete globalThis.location;
    globalThis.WebSocket = Native;
  });
  globalThis.WebSocket = class {
    readyState = 1;
    constructor(url, protocols) {
      assert.equal(url, 'wss://compatible.example/custom/v1/responses');
      assert(protocols.includes('openai-insecure-api-key.' + config.apiKey));
      queueMicrotask(() => this.onopen());
    }
    send(data) {
      const body = JSON.parse(data);
      queueMicrotask(() => {
        if (body.previous_response_id) return this.close();
        for (const event of events(true)) this.onmessage({ data: JSON.stringify(event) });
      });
    }
    close() {
      this.readyState = 3;
      this.onclose?.();
    }
  };
  const http = t.mock.method(globalThis, 'fetch', async () => stream(false));
  const task = loop({ ...config, baseUrl: 'https://compatible.example/custom/v1' });
  await assert.rejects(task.run(), /WebSocket interrupted/);
  assert.equal(task.calls(), 1);
  assert.equal(http.mock.callCount(), 0);
  const trace = task.item.debug.events;
  assert(!JSON.stringify(trace).includes(config.apiKey));
  assert.deepEqual(
    trace.filter((e) => e.type === 'api.request').map((e) => e.transport),
    ['responses-ws', 'responses-ws'],
  );
});

test('the settings connection test uses the same incremental transport as the agent', async (t) => {
  const { probeModel } = await import('../../src/authoring/model-probe.js');
  t.mock.method(Math, 'random', () => 0);
  globalThis.document = {
    createElement: () => ({
      getContext: () => ({ fillRect() {} }),
      toDataURL: () => 'data:image/png;base64,AA==',
    }),
  };
  t.after(() => delete globalThis.document);
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    requests.push(JSON.parse(init.body));
    if (String(_).endsWith('/responses/compact')) return new Response(null, { status: 503 });
    if (requests.at(-1).input.at(-1).type === 'compaction_trigger') {
      const item = { type: 'compaction', id: 'cmp_item', encrypted_content: 'packed' };
      return sse([
        { type: 'response.output_item.done', item },
        { type: 'response.completed', response: { output: [item] } },
      ]);
    }
    return stream(requests.length === 1, true);
  });
  const result = await probeModel(config, new AbortController().signal);
  assert.equal(result.image, true);
  assert.equal(result.continuation, false);
  assert.equal(result.compaction, true);
  assert.equal(result.triggerMode, 'http-sse');
  assert.equal(requests.length, 3);
  assert.equal(requests.at(-1).stream, true);
  assert.equal(requests.at(-1).store, false);
  assert.equal(requests[1].previous_response_id, 'resp_1');
  assert.deepEqual(
    requests[1].input.map((item) => item.type),
    ['function_call_output'],
  );
  assert.equal(transportStatus(config).incremental, true);
});

function sse(events) {
  return new Response(events.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join(''), {
    headers: { 'content-type': 'text/event-stream' },
  });
}

function interaction(action) {
  const interaction = { id: action ? 'first' : 'second', status: 'completed' };
  return sse([
    { event_type: 'interaction.created', interaction },
    {
      event_type: 'step.start',
      index: 0,
      step: action
        ? { type: 'function_call', name: 'python', id: 'py' }
        : { type: 'model_output', content: [] },
    },
    {
      event_type: 'step.delta',
      index: 0,
      delta: action
        ? { type: 'arguments_delta', arguments: '{"code":"print(1)"}' }
        : { type: 'text', text: 'OK' },
    },
    { event_type: 'step.stop', index: 0 },
    { event_type: 'interaction.completed', interaction },
  ]);
}

for (const storeResponses of [true, false])
  test(
    'Gemini Interactions respects storage consent and continues tool results, store=' + storeResponses,
    async (t) => {
      const requests = [];
      const google = {
        ...config,
        baseUrl: 'https://generativelanguage.googleapis.com',
        model: 'gemini-3.1-pro-preview',
        protocol: storeResponses ? '' : 'interactions',
        storeResponses,
      };
      t.mock.method(globalThis, 'fetch', async (url, init) => {
        assert.equal(String(url), google.baseUrl + '/v1beta/interactions');
        requests.push(JSON.parse(init.body));
        return interaction(requests.length === 1);
      });
      const task = loop(google);
      await task.run();
      assert.equal(task.calls(), 1);
      assert.equal(task.item.answer, 'OK');
      assert.deepEqual(
        requests.map((r) => r.store),
        [storeResponses, storeResponses],
      );
      assert.equal(requests[1].previous_interaction_id, storeResponses ? 'first' : undefined);
      assert.equal(
        requests[1].input.some((item) => item.type === 'user_input'),
        !storeResponses,
      );
      assert.equal(requests[1].input.at(-1).type, 'function_result');
      assert.equal(transportStatus(google).incremental, storeResponses);
    },
  );

test('Unavailable Gemini Interactions never replays on another endpoint', async (t) => {
  const google = {
    ...config,
    baseUrl: 'https://gemini.example/custom',
    model: 'gemini-test',
    protocol: '',
    endpoints: ['gemini'],
    storeResponses: true,
  };
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    urls.push(String(url));
    return Response.json({ error: { message: 'Unknown endpoint' } }, { status: 404 });
  });
  await assert.rejects(loop(google).run());
  assert.deepEqual(urls, [google.baseUrl + '/interactions']);
});

test('Anthropic Messages reports rejected cache options without replay', async (t) => {
  const anthropic = {
    ...config,
    baseUrl: 'https://claude.example/v1',
    model: 'claude-opus-4-6',
    protocol: '',
    endpoints: ['anthropic-messages'],
  };
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(String(url), anthropic.baseUrl + '/messages');
    requests.push(JSON.parse(init.body));
    return Response.json(
      { type: 'error', error: { type: 'invalid_request_error', message: 'Unexpected cache_control' } },
      { status: 400 },
    );
  });
  await assert.rejects(loop(anthropic).run(), /cache_control/);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].cache_control, { type: 'ephemeral' });
  assert(!('previous_response_id' in requests[0]));
});

test('Authentication and quota errors never cause a protocol change or replay', async (t) => {
  const provider = { ...config, baseUrl: 'https://errors.example/v1', protocol: '' };
  const attempts = [];
  let status;
  t.mock.method(globalThis, 'fetch', async (url) => {
    attempts.push(url);
    return Response.json({ error: { message: 'Endpoint not supported for this account' } }, { status });
  });
  for (status of [401, 403, 429]) await assert.rejects(loop(provider).run());
  assert.deepEqual(attempts, Array(3).fill(provider.baseUrl + '/responses'));
  assert.equal(transportStatus(provider), undefined);
});

test('A failed upgrade is skipped for the next task but settings always retries the direct socket', async (t) => {
  const { modelTransport } = await import('../../src/authoring/model-transport.js');
  const provider = { ...config, baseUrl: 'https://http-only.example/v1' };
  const native = globalThis.WebSocket;
  globalThis.location = new URL('https://lite.example/');
  t.after(() => {
    delete globalThis.location;
    globalThis.WebSocket = native;
  });
  let upgrades = 0;
  globalThis.WebSocket = class {
    constructor() {
      upgrades++;
      queueMicrotask(() => this.onerror());
    }
    close() {}
  };
  t.mock.method(globalThis, 'fetch', async () => stream(false));
  await loop(provider).run();
  await loop(provider).run();
  assert.equal(upgrades, 1);
  assert.deepEqual(transportStatus(provider).reasons, ['socket']);
  const transport = await modelTransport(provider, null, null, new AbortController().signal, true);
  transport.close();
  assert.equal(upgrades, 2);
});

test('An expanded workspace catalog updates schemas and budget without restarting Responses', async (t) => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    requests.push(JSON.parse(init.body));
    return stream(requests.length === 1, true);
  });
  const budgets = [];
  const item = {
    answer: '',
    notes: [],
    debug: {
      model() {},
      record(name, data) {
        if (name === 'context.budget') budgets.push(data);
      },
    },
  };
  let tools = { check_connection: tool({ inputSchema: z.object({ color: z.string() }) }) };
  await runLoop({
    item,
    config: { ...config, baseUrl: 'https://tools.example/v1', storeResponses: true },
    signal: new AbortController().signal,
    instructions: 'test',
    prompt: [{ role: 'user', content: 'task' }],
    refreshTools: () => tools,
    async execute(call) {
      assert.equal(call.input.color, 'red');
      tools = { ...tools, observe: tool({ inputSchema: z.object({ depth: z.boolean() }) }) };
      return { value: 'enabled', content: [] };
    },
    text() {},
    usage() {},
  });
  assert.equal(requests.length, 2);
  assert.deepEqual(
    requests[1].tools.map((t) => t.name),
    ['check_connection', 'observe'],
  );
  assert.equal(requests[1].previous_response_id, undefined);
  assert.deepEqual(
    requests[1].input.map((i) => i.type ?? i.role),
    ['developer', 'user', 'function_call', 'function_call_output'],
  );
  assert.equal(budgets.length, 2);
  assert.ok(budgets[1].schemaBytes > budgets[0].schemaBytes);
  assert.ok(budgets[1].budget < budgets[0].budget);
});

test('Native compaction uses the open socket, then SSE if the socket trigger fails', async (t) => {
  const { probeCompaction } = await import('../../src/authoring/model-compaction.js');
  const signal = new AbortController().signal;
  const calls = [];
  const reply = () => sse([{
    type: 'response.completed',
    response: { output: [{ type: 'compaction', id: 'cmp_test', encrypted_content: 'packed' }] },
  }]);
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push(url);
    if (url.endsWith('/compact')) return new Response(null, { status: 503 });
    assert.equal(JSON.parse(init.body).stream, true);
    return reply();
  });
  const ws = async (_, init) => {
    calls.push('ws');
    const body = JSON.parse(init.body);
    assert.equal(body.input.at(-1).type, 'compaction_trigger');
    assert.equal(body.previous_response_id, undefined);
    assert.equal(body.store, false);
    if (calls.length > 1) throw Error('Socket closed');
    return reply();
  };
  assert.equal((await probeCompaction(config, signal, ws)).triggerMode, 'responses-ws');
  assert.deepEqual(calls, ['ws']);
  assert.equal((await probeCompaction(config, signal, ws)).triggerMode, 'http-sse');
  assert.deepEqual(calls, ['ws', 'ws', config.baseUrl + '/responses']);
});

test('Native compaction restores the entire provider window and pinned task on stateless HTTP', async (t) => {
  const { compactHistory } = await import('../../src/create/engine.js');
  const provider = { ...config, baseUrl: 'https://native.example/v1', storeResponses: false };
  const output = [
    { role: 'user', content: 'retained evidence' },
    { type: 'compaction', id: 'cmp_1', encrypted_content: 'opaque-payload' },
  ];
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.input.at(-1).type === 'compaction_trigger') return new Response(null, { status: 503 });
    if (url.endsWith('/responses/compact')) {
      assert.equal(body.input.at(-1).role, 'assistant');
      return Response.json({ output, usage: { output_tokens: 30 } });
    }
    requests.push(body);
    return stream(requests.length === 1);
  });
  const goal = { role: 'user', layer: 'task', content: 'original task' };
  const previous = await compactHistory({ messages: [goal, { role: 'assistant', content: 'progress' }] }, provider, false);
  const item = { answer: '', notes: [], debug: createTrace([]) };
  await runLoop({
    item, previous, config: provider, signal: new AbortController().signal, instructions: 'Use Python',
    prompt: [{ role: 'user', content: 'continue' }],
    tools: { python: tool({ inputSchema: z.object({ code: z.string() }) }) },
    execute: async () => ({ value: 'OK', content: [] }), usage() {}, text() {},
  });
  assert.equal(requests.length, 2);
  for (const body of requests) {
    assert.equal(body.previous_response_id, undefined);
    assert.deepEqual(body.input.slice(0, 3), [{ role: 'developer', content: 'Use Python' }, ...output]);
    assert.equal(body.input.filter(p => p.role === 'developer').length, 1);
    assert.equal(body.input.filter(p => p.type === 'compaction').length, 1);
    assert.match(JSON.stringify(body.input[3]), /original task/);
  }
  assert(!JSON.stringify(item.debug.events).includes('opaque-payload'));
});
