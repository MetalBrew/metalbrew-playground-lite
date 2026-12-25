import assert from 'node:assert/strict';
import test from 'node:test';
import { tool } from 'ai';
import { z } from 'zod';
import { runLoop } from '../../src/create/engine.js';
import { imageWindow } from '../../src/create/media.js';
import { createTrace } from '../../src/create/debug.js';
import { transportStatus } from '../../src/authoring/model-transport.js';

const config = {
  baseUrl: 'https://nowcoding.ai/v1',
  model: 'gpt-test',
  apiKey: 'test-only',
  protocol: 'responses',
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
  const item = { answer: '', notes: [], debug: createTrace([], () => true) };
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

for (const fallback of [false, true])
  test('Responses HTTP only sends new tool results, fallback=' + fallback, async (t) => {
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (_, init) => {
      const body = JSON.parse(init.body);
      requests.push(body);
      if (fallback && body.previous_response_id)
        return Response.json(
          { error: { code: 'previous_response_not_found', message: 'Previous response not found' } },
          { status: 400 },
        );
      return stream(requests.length === 1);
    });
    const task = loop();
    await task.run();
    assert.equal(task.calls(), 1);
    assert.equal(requests.length, fallback ? 3 : 2);
    assert.equal(requests[1].previous_response_id, 'resp_1');
    assert.deepEqual(
      requests[1].input.filter((i) => i.type).map((i) => i.type),
      ['function_call_output'],
    );
    assert.equal(requests[1].input.at(-1).output, 'result');
    if (fallback) {
      assert(!requests[2].previous_response_id);
      assert(requests[2].input.some((i) => i.type === 'function_call'));
    }
    assert.equal(task.item.answer, 'OK');
    assert.equal(transportStatus(config).incremental, !fallback);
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
  assert.deepEqual(
    requests.map((request) => request.store),
    [false, false],
  );
  assert.deepEqual(
    requests[1].input.map((item) => item.type ?? item.role),
    ['system', 'function_call_output'],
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
test('image window preserves latest batch, user images and local originals', () => {
  const file = { type: 'file', data: new Uint8Array(2) };
  const images = Array.from({ length: 9 }, (_, i) => ({
    role: 'user',
    content: [{ ...file, observation: true, filename: String(i) }],
  }));
  const m = [{ role: 'user', content: [file] }, ...images];
  const win = imageWindow(m);
  assert.equal(win.archived, 5);
  assert.deepEqual(
    win.messages.flatMap((x) => x.content.filter((p) => p.type === 'file').map((p) => p.filename)),
    [undefined, '0', '6', '7', '8'],
  );
  assert.equal(images[1].content[0].type, 'file');
  assert.equal(imageWindow(win.messages), undefined);
});

test('WS loss before output tries HTTP continuation then full SSE without repeating the action', async (t) => {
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
  const http = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const body = JSON.parse(init.body);
    http.push(body);
    if (body.previous_response_id)
      return Response.json({ error: { message: 'unsupported previous_response_id' } }, { status: 400 });
    return stream(false);
  });
  const task = loop({ ...config, baseUrl: 'https://compatible.example/custom/v1' });
  await task.run();
  assert.equal(task.calls(), 1);
  assert.equal(task.item.answer, 'OK');
  assert.equal(http.length, 2);
  assert.equal(http[0].previous_response_id, 'resp_1');
  assert.equal(http[1].previous_response_id, undefined);
  assert.equal(http[1].input.filter((row) => row.type === 'function_call').length, 1);
  const trace = task.item.debug.events;
  assert(!JSON.stringify(trace).includes(config.apiKey));
  assert.deepEqual(
    trace.filter((e) => e.type === 'api.request').map((e) => e.transport),
    ['responses-ws', 'responses-ws', 'responses-http', 'http-sse'],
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
    return stream(requests.length === 1, true);
  });
  const result = await probeModel(config, new AbortController().signal);
  assert.equal(result.image, true);
  assert.equal(result.continuation, false); // A gateway that ignored the ID only returned OK.
  assert.equal(requests.length, 2);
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

test('Unavailable Gemini Interactions falls back to GenerateContent at the same base', async (t) => {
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
    if (urls.length === 1) return Response.json({ error: { message: 'Unknown endpoint' } }, { status: 404 });
    const body = JSON.parse(init.body);
    assert(!('store' in body));
    assert(body.contents.length);
    return sse([
      { candidates: [{ content: { role: 'model', parts: [{ text: 'OK' }] }, finishReason: 'STOP' }] },
    ]);
  });
  const task = loop(google);
  await task.run();
  assert.equal(task.item.answer, 'OK');
  assert.deepEqual(urls, [
    google.baseUrl + '/interactions',
    google.baseUrl + '/models/gemini-test:streamGenerateContent?alt=sse',
  ]);
  assert.equal(transportStatus(google).protocol, 'google');
  assert.deepEqual(transportStatus(google).reasons, ['interactions']);
});

test('Anthropic Messages retries only the rejected cache option, never sends continuation IDs', async (t) => {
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
    if (requests.length === 1)
      return Response.json(
        { type: 'error', error: { type: 'invalid_request_error', message: 'Unexpected cache_control' } },
        { status: 400 },
      );
    return sse([
      {
        type: 'message_start',
        message: {
          id: 'msg',
          model: anthropic.model,
          role: 'assistant',
          type: 'message',
          content: [],
          usage: { input_tokens: 4, output_tokens: 1 },
        },
      },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'OK' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
      { type: 'message_stop' },
    ]);
  });
  const task = loop(anthropic);
  await task.run();
  assert.equal(task.item.answer, 'OK');
  assert.deepEqual(requests[0].cache_control, { type: 'ephemeral' });
  assert(!('cache_control' in requests[1]));
  assert(!('previous_response_id' in requests[1]));
  assert.deepEqual(transportStatus(anthropic).reasons, ['cache']);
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
  assert.equal(requests[1].previous_response_id, 'resp_1');
  assert.deepEqual(
    requests[1].input.map((i) => i.type ?? i.role),
    ['system', 'function_call_output'],
  );
  assert.equal(budgets.length, 2);
  assert.ok(budgets[1].schemaBytes > budgets[0].schemaBytes);
  assert.ok(budgets[1].budget < budgets[0].budget);
});
