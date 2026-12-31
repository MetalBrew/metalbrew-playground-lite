import assert from 'node:assert/strict';
import test from 'node:test';
import { unpack } from '../workshop/archive.mjs';
import { tool } from 'ai';
import { z } from 'zod/mini';
import { conversationModel } from '../../src/create/storage.js';
import { ruaReply } from '../../src/create/rua/outcome.js';
import { compact, contextMeter, estimate } from '../../src/create/context.js';
import { runLoop } from '../../src/create/engine.js';
import { imageBytes, collectMedia, mediaThrough, photoAttachment, ruaPrompts } from '../../src/create/media.js';
import { contextBudget, protocol } from '../../src/authoring/reasoning.js';

const png =
  'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKElEQVR4nO3NsQ0AAAzCMP5/un0CNkuZ41wybXsHAAAAAAAAAAAAxR4yw/wuPL6QkAAAAABJRU5ErkJggg==';
const config = { model: 'test', apiKey: 'test', baseUrl: 'https://test.example/v1' };
const headers = { 'content-type': 'text/event-stream' };
const line = (delta, finish_reason = null) =>
  'data: ' + JSON.stringify({ model: 'test', choices: [{ index: 0, delta, finish_reason }] }) + '\n\n';
const python = { python: tool({ inputSchema: z.object({ code: z.string().check(z.regex(/\S/)) }) }) };
function stream(content, finish_reason = 'stop') {
  const delta = typeof content === 'string' ? { content } : { tool_calls: content };
  return new Response(line(delta) + (finish_reason && line({}, finish_reason) + 'data: [DONE]\n\n'), {
    headers,
  });
}
function openStream() {
  const encoder = new TextEncoder();
  let output;
  const body = new ReadableStream({
    start(controller) {
      output = controller;
    },
  });
  return {
    response: new Response(body, { headers }),
    push(delta) {
      output.enqueue(encoder.encode(line(delta)));
    },
    finish() {
      output.enqueue(encoder.encode(line({}, 'tool_calls') + 'data: [DONE]\n\n'));
      output.close();
    },
    fail() {
      output.error(Error('stream lost'));
    },
  };
}
const call = (i, name = 'write_file', args = '{}') => ({
  index: 0,
  id: 'id' + i,
  type: 'function',
  function: { name, arguments: args },
});
function setup(t, fetch) {
  const controller = new AbortController();
  const item = { answer: '', notes: [] };
  const effects = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => fetch(JSON.parse(init.body)));
  const options = {
    item,
    config,
    signal: controller.signal,
    instructions: 'system',
    prompt: [{ role: 'user', content: 'goal' }],
    tools: {
      write_file: tool({ inputSchema: z.object({}) }),
      read_file: tool({ inputSchema: z.object({ path: z.string() }) }),
    },
    async execute(c) {
      if (c.invalid) return { value: c.error.message, content: [], failed: true };
      effects.push(c.toolCallId);
      return { value: 'OK', content: [] };
    },
    usage() {},
    text(delta) {
      item.answer += delta;
    },
  };
  return { item, options, effects, controller };
}

test('No default step limit, valid pairs after 101 calls and compaction via the main model', async (t) => {
  let n = 0;
  const summaries = [];
  const state = setup(t, (body) => {
    if (!body.stream) {
      summaries.push(body.model);
      return Response.json({
        model: config.model,
        choices: [
          { index: 0, message: { role: 'assistant', content: 'goal and progress' }, finish_reason: 'stop' },
        ],
      });
    }
    for (const [i, m] of body.messages.entries())
      if (m.role === 'tool') {
        assert.equal(body.messages[i - 1].tool_calls[0].id, m.tool_call_id);
      }
    return n < 101 ? stream([call(n++)], 'tool_calls') : stream('complete');
  });
  await runLoop({
    ...state.options,
    config: { ...config, context: 3200, threshold: 2600, secondary: 'helper' },
  });
  assert.equal(state.effects.length, 101);
  assert.equal(state.effects[64], 'id64');
  assert.equal(state.item.final, 'complete');
  assert(summaries.length > 0);
  assert.deepEqual([...new Set(summaries)], [config.model]);
});

for (const tier of ['active', 'passive', 'forced']) {
  test('RUA compaction at a complete Python boundary: ' + tier, async (t) => {
    let calls = 0,
      waits = 0;
    const triggers = [];
    const { item, options } = setup(t, (body) => {
      if (!body.stream) {
        assert.equal(calls, tier === 'forced' ? 1 : 2);
        return Response.json({
          model: config.model,
          choices: [{ index: 0, message: { role: 'assistant', content: 'progress' }, finish_reason: 'stop' }],
        });
      }
      if (triggers.length) return stream('done');
      assert.equal(body.messages.filter((m) => m.content?.includes('compact()')).length, 1);
      assert.ok(calls < 2);
      const code = calls && tier === 'active' ? 'compact()' : 'observe()';
      return stream([call(++calls, 'python', JSON.stringify({ code }))], 'tool_calls');
    });
    item.debug = {
      model() {},
      record(name, data) {
        if (name === 'context.trigger') triggers.push(data.tier);
      },
    };
    await runLoop({
      ...options,
      tools: python,
      config: { ...config, context: 10000 },
      prompt: Array.from({ length: 9 }, () => ({ role: 'user', content: 'x'.repeat(2400) })),
      compactDelay: () => (calls === 1 && !waits ? 'motion' : undefined),
      settleForCompaction() {
        waits++;
      },
      execute({ input }) {
        if (input.code === 'compact()') item.compactRequested = true;
        const size = tier === 'forced' ? 7500 : tier === 'passive' && calls === 1 ? 5250 : 0;
        return { value: 'y'.repeat(size), content: [] };
      },
    });
    assert.deepEqual(triggers, [tier]);
    assert.equal(waits, tier === 'forced' ? 1 : 0);
    assert.equal(item.final, 'done');
  });
}

test('Schema errors reach the model but interrupted workspace calls never run or retry', async (t) => {
  let requests = 0;
  const state = setup(t, (body) => {
    if (!requests++) return stream([call(1, 'read_file')], 'tool_calls');
    assert.match(body.messages.at(-1).content, /path/);
    state.item.notes.push({
      text: 'correction',
      state: 'queued',
      update(s) {
        this.state = s;
      },
    });
    return stream([call(2)], '');
  });
  await assert.rejects(runLoop(state.options), /finish reason/);
  assert.equal(requests, 2);
  assert.deepEqual(state.effects, []);
  assert.equal(state.item.notes[0].state, 'queued');
  assert.equal(state.item.messages.at(-1).content[0].toolCallId, 'id1');
});

test('Follow-ups are delivered in order before the next reply, including after a text-only step', async (t) => {
  const notes = ['first', 'second'].map((text) => ({
    text,
    state: 'queued',
    update(s) {
      this.state = s;
    },
  }));
  let requests = 0;
  const { item, options } = setup(t, (body) => {
    if (!requests++) {
      item.notes.push(...notes);
      return stream('progress');
    }
    assert.deepEqual(
      body.messages.slice(-2).map((m) => m.content),
      ['first', 'second'],
    );
    assert(notes.every((n) => n.state === 'queued'));
    return stream('answer');
  });
  await runLoop({
    ...options,
    text(delta) {
      if (delta.includes('answer')) assert(notes.every((n) => n.state === 'delivered'));
      options.text(delta);
    },
  });
  assert.equal(requests, 2);
  assert.equal(item.answer.slice(0, item.finalAt), 'progress');
  assert.equal(item.final, 'answer');
  assert.equal(item.answer, 'progress\n\nanswer');
});

test('An interrupted response retains delivered instructions but not partial assistant history', async (t) => {
  const updates = [];
  let requests = 0;
  const { item, options } = setup(t, (body) => {
    assert.equal(body.messages.filter((m) => m.content === 'correction').length, 1);
    requests++;
    return stream('partial', '');
  });
  item.notes.push({
    text: 'correction',
    state: 'queued',
    update(s) {
      this.state = s;
      updates.push(s);
    },
  });
  await assert.rejects(runLoop(options), /finish reason/);
  assert.deepEqual(updates, ['delivered']);
  assert.equal(requests, 1);
  assert.equal(item.answer, 'partial');
  assert.deepEqual(
    item.messages.map((m) => m.content),
    ['goal', 'correction'],
  );
});

test('Follow-ups while a background job finishes are still delivered in the current turn', async (t) => {
  const { item, options } = setup(t, (body) =>
    stream(body.messages.at(-1).content === 'late' ? 'updated' : 'first'),
  );
  await runLoop({
    ...options,
    settle() {
      if (!item.notes.length)
        item.notes.push({
          text: 'late',
          state: 'queued',
          update(s) {
            this.state = s;
          },
        });
    },
  });
  assert.equal(item.notes[0].state, 'delivered');
  assert.equal(item.final, 'updated');
});

test('Gateway image rejection keeps the observation and tool output without replaying work', async (t) => {
  let n = 0;
  const state = setup(t, (body) => {
    if (!n++) return stream([call(1)], 'tool_calls');
    const text = JSON.stringify(body.messages);
    assert.match(text, /image_url/);
    assert.match(text, /"tool_call_id":"id1"/);
    return Response.json({ error: { message: 'Invalid image' } }, { status: 400 });
  });
  const execute = async (c) => ({
    ...(await state.options.execute(c)),
    content: [
      { type: 'file', filename: '/media/frame.png', data: imageBytes(png).data, mediaType: 'image/png' },
    ],
  });
  await assert.rejects(runLoop({ ...state.options, execute }), /Invalid image/);
  assert.deepEqual(state.effects, ['id1']);
  assert.equal(n, 2);
  assert.equal(state.item.messages.at(-1).content[0].filename, '/media/frame.png');
});

test('Abort during first tool does not start queued write or another request', async (t) => {
  let requests = 0;
  const state = setup(t, () => {
    requests++;
    return stream([call(1), { ...call(2), index: 1 }], 'tool_calls');
  });
  await assert.rejects(
    runLoop({
      ...state.options,
      execute: async (c) => {
        state.controller.abort();
        return state.options.execute(c);
      },
    }),
    { name: 'AbortError' },
  );
  assert.equal(requests, 1);
  assert.deepEqual(state.effects, ['id1']);
  assert.deepEqual(
    state.item.messages.at(-1).content.map((p) => p.output.type),
    ['error-text', 'error-text'],
  );
});

test('Truncation and filtering cannot report an earlier progress message as final', async (t) => {
  for (const [raw, reason] of [
    ['length', 'length'],
    ['content_filter', 'content-filter'],
  ]) {
    const state = setup(t, () => stream('progress', raw));
    await runLoop(state.options);
    assert.equal(state.item.reason, reason);
    assert.equal(state.item.final, undefined);
  }
});

test('RUA suggestions use only the bound robot’s visible text and project images', () => {
  const binding = { backend: 'sim', project: 'example', id: 'Cyan' };
  const first = 'scene/assets/first.png', second = 'scene/assets/second.png';
  const files = new Map([
    [first, imageBytes(png).data],
    [second, imageBytes(png).data],
    ['broken.png', Uint8Array.of(1, 2, 3)],
    ['file.npz', Uint8Array.of(80, 75, 3, 4)],
  ]);
  const config = {
    ruaPrompts: [
      { robot: 'Cyan', prompt: 'Look around' },
      { robot: 'Cyan', images: [first] },
      { robot: 'Cyan', images: [second, first, second] },
      { robot: 'Cyan', prompt: { zh: '按图摆放', en: 'Match the photo' }, images: [second] },
      { robot: 'Cyan', images: ['missing.png', 'broken.png', 'file.npz'], prompt: '  ' },
      { robot: 'Amber', prompt: 'Another robot' },
      { prompt: 'Unbound' },
    ],
  };
  const live = { project: { id: 'example', files }, status: () => ({ config }) };
  const entries = ruaPrompts(live, binding, 'en');
  assert.deepEqual(entries.map(({ prompt, images }) => [prompt, images.map((image) => image.name)]), [
    ['Look around', []],
    ['', ['first.png']],
    ['', ['second.png', 'first.png']],
    ['Match the photo', ['second.png']],
  ]);
  assert.equal(ruaPrompts(live, binding, 'zh').at(-1).prompt, '按图摆放');
  for (const target of [null, { ...binding, project: 'other' }, { ...binding, backend: 'real' }])
    assert.deepEqual(ruaPrompts(live, target, 'en'), []);
  const { name, frame, preview } = entries[1].images[0];
  assert.equal(preview, 'data:image/png;base64,' + png);
  assert.equal(frame.data, files.get(first));
  const file = new File([frame.data], name, { type: frame.mediaType });
  const photo = photoAttachment(file, frame, preview);
  assert.equal(photo.original, file);
  assert.deepEqual(photo.frame.reference, { kind: 'photo', name });
  assert.deepEqual(Object.keys(photo).sort(), ['file', 'frame', 'id', 'original', 'preview']);
});

test('Normalize raw and prefixed PNG including Python newlines, reject invalid frames and keep index across compaction', async (t) => {
  const url = 'data:image/png;base64,' + png;
  for (const text of [url + '\n', png.replace(/=+$/, ''), png.slice(0, 20) + '\r\n' + png.slice(20)]) {
    assert.equal(Buffer.from(imageBytes(text).data).toString('base64'), png);
  }
  for (const bad of [
    '',
    url + '?',
    'data:image/png;base64,' + url,
    url.replace('png', 'jpeg'),
    png.slice(0, -8),
  ]) {
    assert.throws(() => imageBytes(bad));
  }
  globalThis.createImageBitmap = async () => ({ width: 32, height: 32, close() {} });
  t.after(() => {
    delete globalThis.createImageBitmap;
  });
  const files = new Map();
  const { signal } = new AbortController();
  await assert.rejects(collectMedia(files, ['broken'], {}, signal), /Invalid/);
  const { content, assets, previews } = await collectMedia(files, [url, png], { toolCallId: 'a' }, signal);
  assert.equal(previews.length, 2);
  assert.equal(previews[0].data, files.get(assets[0].path));
  assert.equal(previews[0].data, previews[1].data);
  assert.equal(assets[0].path, assets[1].path);
  assert.equal(files.size, 2);
  const next = await compact(
    [
      { role: 'user', content },
      { role: 'user', content: 'next'.repeat(500) },
    ],
    500,
    async () => 'summary',
  );
  assert.match(next[0].content, /media\/index.jsonl/);
  assert.equal(Buffer.from(files.get(assets[0].path)).toString('base64'), png);
});

test('Media index retains mixed attachment order, original videos and image-only numbering across branches', async () => {
  const files = new Map();
  const { signal } = new AbortController();
  const photo = { ...imageBytes(png), width: 32, height: 32, reference: { kind: 'photo' } };
  const clip = { name: 'demo.mov', data: new Uint8Array([1, 2, 3]), mediaType: 'video/quicktime' };
  const { content, assets, previews } = await collectMedia(files, [photo, clip, photo], { turn: 1 }, signal);
  assert.deepEqual(content.filter(p => p.type === 'file').map(p => p.mediaType), ['image/png', 'video/quicktime', 'image/png']);
  assert.deepEqual(assets.map(a => a.reference?.number), [1, undefined, 2]);
  assert.equal(previews.length, 2);
  const path = assets[1].path;
  assert.match(path, /^\/media\/.+\.mov$/);
  assert.equal(files.get(path), clip.data);
  const again = await collectMedia(files, [clip], { turn: 2 }, signal);
  assert.equal(again.assets[0].path, path);
  const branch = mediaThrough(files, 1);
  assert.equal(branch.get(path), clip.data);
  assert.deepEqual(branch.get('/media/index.jsonl').trim().split('\n').map(JSON.parse), JSON.parse(JSON.stringify(assets)));
  assert.equal(mediaThrough(files, 0).size, 0);
  await assert.rejects(collectMedia(files, [{ ...clip, data: new Uint8Array() }], {}, signal), /Empty video/);
});

test('Protocol and usable context follow deployment and explicit settings', () => {
  const cfg = { ...config, model: 'gpt-6.3-astra', baseUrl: 'https://nowcoding.ai/v1' };
  assert.equal(protocol(cfg), 'responses');
  assert.equal(protocol({ ...cfg, protocol: 'chat' }), 'chat');
  assert.equal(contextBudget(cfg).context, 272000);
  assert.equal(contextBudget({ context: 25000 }, { context_length: 10000 }).context, 10000);
});

test('Deployment context rejection preserves the correction without a fallback request', async (t) => {
  let calls = 0;
  const state = setup(t, (body) => {
    calls++;
    assert.match(JSON.stringify(body.messages), /correction/);
    return Response.json({ error: { message: 'maximum context length is 8,192 tokens' } }, { status: 400 });
  });
  await assert.rejects(
    runLoop({
      ...state.options,
      previous: {
        messages: [
          { role: 'user', content: 'old' },
          { role: 'assistant', content: 'data'.repeat(9000) },
          { role: 'user', content: 'correction' },
        ],
      },
    }),
    /maximum context length/,
  );
  assert.equal(calls, 1);
  assert.equal(state.item.messages.at(-2).content, 'correction');
});

test('A completed step is reused across turns, explicit protocol switch strips incompatible reasoning', async (t) => {
  const previous = {
    deployment: 'other',
    messages: [
      { role: 'user', content: 'earlier' },
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'hidden' },
          { type: 'text', text: 'final delivery', providerOptions: { openai: { itemId: 'private-id' } } },
        ],
      },
    ],
  };
  const state = setup(t, (body) => {
    const wire = JSON.stringify(body.messages);
    assert.match(wire, /final delivery/);
    assert.doesNotMatch(wire, /hidden|private-id/);
    return stream('ok');
  });
  await runLoop({ ...state.options, previous });
  assert.equal(previous.messages[1].content.length, 2);
});

test('Auto and pinned Responses report an unavailable endpoint without replay', async (t) => {
  const auto = { ...config, baseUrl: 'https://nowcoding.ai/v1', model: 'gpt-6.3-astra', effort: 'low' };
  let attempts = 0;
  const state = setup(t, (body) => {
    attempts++;
    assert.equal(body.store, false);
    assert(body.include.includes('reasoning.encrypted_content'));
    return Response.json({ error: { message: 'Unknown endpoint' } }, { status: 404 });
  });
  await assert.rejects(runLoop({ ...state.options, config: auto }), /Unknown endpoint/);
  await assert.rejects(
    runLoop({
      ...state.options,
      item: { answer: '', notes: [] },
      config: { ...auto, protocol: 'responses' },
    }),
    /Unknown endpoint/,
  );
  assert.equal(attempts, 2);
});

test('RUA only accepts a leading outcome on a complete final reply, keeping provider history intact', async (t) => {
  for (const [chunks, expected, answer] of [
    [['  [ru', 'a:completed]', '  ', '检查完成'], 'completed', '检查完成'],
    [['[rua:stopped]'], 'stopped', ''],
    [['[rua:blocked] 缺少目标位置'], 'blocked', '缺少目标位置'],
    [['[result](url) [rua:completed]'], 'ended', '[result](url) [rua:completed]'],
    [['[rua:comp'], 'ended', '[rua:comp'],
  ]) {
    const { item, options } = setup(
      t,
      () =>
        new Response(
          chunks.map((content) => line({ content })).join('') + line({}, 'stop') + 'data: [DONE]\n\n',
          {
            headers,
          },
        ),
    );
    await runLoop({ ...options, tools: python, reply: ruaReply });
    assert.equal(item.answer, answer);
    assert.equal(item.final, answer);
    assert.equal(item.outcome, expected);
    assert.equal(item.messages.at(-1).content[0].text, chunks.join(''));
  }
});

test('RUA ignores intermediate and truncated outcomes and ordinary chats preserve status-like text', async (t) => {
  let n = 0;
  const { item, options } = setup(t, () =>
    stream(n++ ? '[rua:blocked] need input' : '[rua:completed] ready'),
  );
  await runLoop({
    ...options,
    tools: python,
    reply: ruaReply,
    settle() {
      if (n === 1)
        item.notes.push({
          text: 'continue',
          state: 'queued',
          update(s) {
            this.state = s;
          },
        });
    },
  });
  assert.equal(item.outcome, 'blocked');
  assert.equal(item.answer, 'ready\n\nneed input');
  assert.equal(item.final, 'need input');
  const partial = setup(t, () => stream('[rua:completed] text', 'length'));
  await runLoop({ ...partial.options, tools: python, reply: ruaReply });
  assert.equal(partial.item.outcome, undefined);
  assert.equal(partial.item.reason, 'length');
  const ordinary = setup(t, () => stream('[rua:completed] example'));
  await runLoop(ordinary.options);
  assert.equal(ordinary.item.answer, '[rua:completed] example');
  assert.equal(ordinary.item.outcome, undefined);
});

test('RUA executes whole Python inputs in order while the model streams and records each once', async (t) => {
  const model = openStream(),
    gate = Promise.withResolvers();
  let requests = 0;
  const state = setup(t, (body) => {
    if (!requests++) return model.response;
    assert.deepEqual(
      body.messages.filter((m) => m.role === 'tool').map((m) => m.tool_call_id),
      ['id1', 'id2'],
    );
    assert.deepEqual(
      body.messages.find((m) => m.role === 'assistant').tool_calls.map((c) => c.id),
      ['id1', 'id2'],
    );
    return stream('done');
  });
  const code = 'print({"a": 1})\nrobot.state()';
  const args = JSON.stringify({ code }),
    split = args.indexOf('}') + 1;
  model.push({
    tool_calls: [
      call(1, 'python', args.slice(0, split)),
      { ...call(2, 'python', '{"code":"print(2)"}'), index: 1 },
    ],
  });
  model.push({ content: 'partial' });
  model.push({ tool_calls: [{ index: 0, function: { arguments: args.slice(split) } }] });
  model.push({ content: 'running' });
  await runLoop({
    ...state.options,
    tools: python,
    async execute(c) {
      const result = await state.options.execute(c);
      if (c.toolCallId === 'id1') {
        assert.equal(c.input.code, code);
        await gate.promise;
      }
      return result;
    },
    text(delta) {
      if (delta === 'partial') assert.deepEqual(state.effects, []);
      if (delta === 'running') {
        assert.deepEqual(state.effects, ['id1']);
        gate.resolve();
        model.finish();
      }
      state.options.text(delta);
    },
  });
  assert.deepEqual(state.effects, ['id1', 'id2']);
  assert.equal(state.item.final, 'done');
});

test('A failed RUA stream interrupts the active call, discards the queue and keeps paired history', async (t) => {
  const model = openStream();
  let requests = 0,
    interrupted = false;
  const state = setup(t, () => {
    requests++;
    return model.response;
  });
  model.push({
    tool_calls: [
      call(1, 'python', '{"code":"print(1)"}'),
      { ...call(2, 'python', '{"code":"print(2)"}'), index: 1 },
    ],
  });
  model.push({ content: 'cut' });
  await assert.rejects(
    runLoop({
      ...state.options,
      tools: python,
      text() {
        model.fail();
      },
      async execute(c, signal) {
        const result = await state.options.execute(c);
        await new Promise((resolve) =>
          signal.addEventListener(
            'abort',
            () => {
              interrupted = true;
              resolve();
            },
            { once: true },
          ),
        );
        return result;
      },
    }),
    (error) => (error.cause ?? error).message === 'stream lost',
  );
  assert.equal(requests, 1);
  assert(interrupted);
  assert.deepEqual(state.effects, ['id1']);
  const [assistant, tools] = state.item.messages.slice(-2);
  assert.deepEqual(
    assistant.content.map((c) => c.toolCallId),
    ['id1', 'id2'],
  );
  assert.deepEqual(
    tools.content.map((c) => c.toolCallId),
    ['id1', 'id2'],
  );
  assert.match(tools.content[0].output.value, /unknown/);
  assert.match(tools.content[1].output.value, /Cancelled/);
});

test('Editing a turn keeps only earlier image references and tool outputs', () => {
  const index = '/media/index.jsonl';
  const first = JSON.stringify({ turn: 1, path: 'a' }) + '\n';
  const files = new Map([
    [index, first + JSON.stringify({ turn: 2, path: 'b' }) + '\n'],
    ['a', new Uint8Array([1])],
    ['b', new Uint8Array([2])],
    ['/media/result-1-log', 'ok'],
    ['/media/result-2-log', 'later'],
  ]);
  const kept = mediaThrough(files, 1);
  assert.deepEqual(
    kept,
    new Map([
      [index, first],
      ['a', files.get('a')],
      ['/media/result-1-log', 'ok'],
    ]),
  );
  assert.equal(mediaThrough(files, 0).size, 0);
  assert.equal(files.size, 5);
});

test('Automatic token budgets use provider metadata, allow overrides and revert on clearing', () => {
  const meta = { context_length: '64000', output_reserve: 16000 };
  const automatic = contextBudget({}, meta);
  assert.deepEqual(automatic, {
    context: 64000,
    threshold: 48000,
    contextSource: 'provider',
    thresholdSource: 'provider',
  });
  assert.deepEqual(contextBudget({ context: '', threshold: '' }, meta), automatic);
  assert.deepEqual(contextBudget({ context: '32,000', threshold: 4096 }, meta), {
    context: 32000,
    threshold: 4096,
    contextSource: 'manual',
    thresholdSource: 'manual',
  });
  assert.deepEqual(contextBudget({ context: 1, threshold: 1 }, { context_length: 0 }), {
    context: 272000,
    threshold: 244800,
    contextSource: 'fallback',
    thresholdSource: 'automaticThreshold',
  });
  assert.equal(contextBudget({}, { inputTokenLimit: 12000, outputTokenLimit: 8000 }).threshold, 10800);
  const defaults = contextBudget({ model: 'gpt-6.3-astra' });
  assert.equal(defaults.threshold, 244800);
  assert.equal(contextBudget({ model: 'gpt-6.2-sol' }).threshold, 450000);
  assert.equal(contextBudget({ context: 8000 }, meta).threshold, 7200);
  assert.equal(contextBudget({ threshold: 64000 }, meta).threshold, 48000);
  const rua = contextBudget({ threshold: 60000 }, meta, true);
  assert.deepEqual([rua.soft, rua.passive, rua.hard], [38760, 45600, 48000]);
  assert.equal(contextBudget({ threshold: 32000 }, meta, true).passive, 32000);
  assert.equal(
    contextBudget({}, { context_length: 100000, auto_compact_token_limit: 92000 }).threshold,
    92000,
  );
  assert.equal(
    contextBudget({}, { top_provider: { context_length: 65536, max_completion_tokens: 32000 } }).threshold,
    58982,
  );
});

test('Server input calibrates the prefix and only retained reasoning counts toward the next step', () => {
  const meter = contextMeter(config, {});
  meter.configure('system', {});
  const frame = { type: 'file', ...imageBytes(png), width: 360, height: 202 };
  const sent = [
    { role: 'user', content: [{ type: 'text', text: 'a'.repeat(9000) }, frame] },
    { role: 'assistant', content: [{ type: 'tool-call', toolName: 'python', toolCallId: 'id', input: {} }] },
  ];
  const usage = {
    inputTokens: 500, outputTokens: 80,
    inputTokenDetails: { cacheReadTokens: 400 },
    outputTokenDetails: { reasoningTokens: 60 },
    raw: { attribution: { items: [{ input_tokens: 500, content: [{}, { input_tokens: 101 }] }] } },
  };
  const next = [...sent, { role: 'user', content: [frame] }];
  meter.commit(sent, usage);
  assert.equal(meter.measure(next).used, 500 + 20 + 4 + 101);
  meter.commit(sent, usage, true);
  meter.commit(next, {});
  assert.equal(meter.measure(next).used, 500 + 80 + 4 + 101);
});

test('manual compaction preserves the last instruction and requires a summary', async () => {
  const messages = [
    { role: 'user', layer: 'task', content: 'Keep the current workspace' },
    { role: 'user', layer: 'task', content: [{ type: 'file', ...imageBytes(png), width: 32, height: 32 }] },
    { role: 'assistant', content: 'Ready' },
  ];
  await assert.rejects(
    compact(messages, 500, async () => '  ', { manual: true }),
    /Empty summary/,
  );
  const result = await compact(messages, 500, async () => 'Project setup complete', { manual: true });
  assert.match(result[0].content, /Project setup complete/);
  assert.match(result[0].content, /tmp\/attachments\/.*inspect_video/);
  const rua = await compact(messages, 500, async () => 'Reference', { rua: true, manual: true });
  assert.doesNotMatch(rua[0].content, /tmp\/attachments|read_file/);
  assert.deepEqual(result.slice(1), messages.slice(0, 2));
  assert.deepEqual(rua.slice(1), messages.slice(0, 2));
  const frames = Array.from({ length: 24 }, (_, i) => ({
    ...messages[1].content[0], observation: true, id: i,
  }));
  const kept = await compact([...messages, { role: 'user', content: frames }], 500, async () => 'Progress', {
    rua: true, manual: true,
  });
  assert.deepEqual(kept.at(-1).content, frames.slice(-8));
  assert.equal(estimate(messages), estimate([...messages.slice(0, -1), {
    role: 'assistant', content: [{ type: 'reasoning', text: '', providerOptions: { openai: { reasoningEncryptedContent: 'x'.repeat(500000) } } }, { type: 'text', text: 'Ready' }],
  }]));
});

test('RUA wakes to read instructions and peer data once, without running later commands from before sleep', async (t) => {
  let requests = 0,
    acknowledged = 0;
  const { options, item, effects } = setup(t, (body) => {
    if (!requests++)
      return stream(
        [
          call(1, 'python', '{"code":"team.sleep()"}'),
          { ...call(2, 'python', '{"code":"print(2)"}'), index: 1 },
        ],
        'tool_calls',
      );
    assert.equal(JSON.stringify(body.messages).split('handoff-ready').length, 2);
    assert.match(JSON.stringify(body.messages), /RUA peer messages:/);
    assert.equal(body.messages.at(-1).content, 'new goal');
    return stream('received');
  });
  await runLoop({
    ...options,
    tools: python,
    execute(c) {
      item.notes.push({
        text: 'new goal',
        wake: true,
        state: 'queued',
        update(s) {
          this.state = s;
        },
      });
      return options.execute(c);
    },
    receive: () =>
      requests && !acknowledged
        ? {
            data: { latest: [{ text: 'handoff-ready' }] },
            acknowledge() {
              acknowledged++;
            },
          }
        : undefined,
  });
  assert.equal(acknowledged, 1);
  assert.equal(requests, 2);
  assert.equal(item.final, 'received');
  assert.equal(item.notes[0].state, 'delivered');
  assert.deepEqual(effects, ['id1']);
});

test('RUA delivers user intent and teammate assignments separately on an active or sleeping turn', async (t) => {
  const sender = 'RUA · Amber';
  const userTask = 'Check both trays';
  const text = 'Check the left tray';
  const { item, options } = setup(t, ({ messages }) => {
    const [mail, wake, note] = messages.slice(-3);
    assert.match(JSON.stringify(mail), /Check both trays/);
    assert.equal(wake.content, 'Delegated task: ' + JSON.stringify({ sender, userTask, text }));
    assert.equal(note.content, 'Coordination message: ' + JSON.stringify({ sender, text }));
    return stream('checking');
  });
  const update = function (state) {
    this.state = state;
  };
  item.notes.push(
    { sender, userTask, text, wake: true, state: 'queued', update },
    { sender, text, state: 'queued', update },
  );
  let delivered = false;
  await runLoop({
    ...options,
    tools: python,
    receive: () =>
      !delivered && {
        data: { latest: [{ from: 'Amber', text, userTask }] },
        acknowledge() {
          delivered = true;
        },
      },
  });
  assert.ok(delivered);
  assert.ok(item.notes.every((note) => note.state === 'delivered'));
});

test('RUA streams only new Python lines and finishes with one complete call', async (t) => {
  const model = openStream(),
    previews = [],
    additions = [];
  let requests = 0;
  const state = setup(t, () => (requests++ ? stream('done') : model.response));
  model.push({ tool_calls: [call(1, 'python', '{"code":"a=')] });
  for (const args of ['1\\', 'n', 'b=2\\n', 'print(', 'b)"}'])
    model.push({ tool_calls: [{ index: 0, function: { arguments: args } }] });
  model.finish();
  await runLoop({
    ...state.options,
    tools: python,
    previewCode(id, code) {
      previews.push([id, code]);
    },
    streamCode(id, code) {
      additions.push([id, code]);
    },
    execute(c) {
      assert.equal(c.input.code, 'a=1\nb=2\nprint(b)');
      return state.options.execute(c);
    },
  });
  assert.deepEqual(previews, [
    ['id1', 'a='],
    ['id1', 'a=1\n'],
    ['id1', 'a=1\nb=2\n'],
    ['id1', 'a=1\nb=2\nprint('],
  ]);
  assert.deepEqual(additions, [
    ['id1', 'a=1\n'],
    ['id1', 'b=2\n'],
  ]);
  assert.deepEqual(state.effects, ['id1']);
});

test('Interrupted Python lines retain a paired tool call with the original ID', async (t) => {
  const model = openStream();
  const state = setup(t, () => model.response);
  model.push({ tool_calls: [call(1, 'python', '{"code":"a=1\\n')] });
  await assert.rejects(
    runLoop({
      ...state.options,
      tools: python,
      streamCode() {
        model.fail();
      },
    }),
    (error) => (error.cause ?? error).message === 'stream lost',
  );
  const [assistant, tools] = state.item.messages.slice(-2);
  assert.deepEqual(assistant.content[0], {
    type: 'tool-call',
    toolName: 'python',
    toolCallId: 'id1',
    input: { code: 'a=1\n' },
  });
  assert.equal(tools.content[0].toolCallId, 'id1');
  assert.deepEqual(state.effects, []);
});

test('Debugging preserves model requests and tool execution, including streaming Python', async (t) => {
  const { createTrace } = await import('../../src/create/debug.js');
  const { debugFile } = await import('../../src/create/debug-export.js');
  const requests = [];
  const { options, effects } = setup(t, (body) => {
    requests.push(body);
    return body.messages.some((message) => message.role === 'tool')
      ? stream('[rua:completed] done')
      : stream([call(1, 'python', JSON.stringify({ code: 'print(1)' }))], 'tool_calls');
  });
  const turns = [];
  for (const enabled of [false, true]) {
    const item = { answer: '', calls: [], notes: [] };
    if (enabled) {
      item.debug = createTrace(turns);
      item.debug.record('turn.start');
    }
    turns.push(item);
    await runLoop({
      ...options,
      item,
      config: { ...config, apiKey: 'local-secret' },
      reply: ruaReply,
      tools: python,
    });
    item.debug?.record('turn.end');
  }
  assert.deepEqual(requests.slice(0, 2), requests.slice(2));
  assert.deepEqual(effects, ['id1', 'id1']);
  assert.deepEqual(turns[0].messages, turns[1].messages);
  const files = unpack(debugFile(turns, 'id', 'local-secret'));
  assert(!Object.values(files).some((data) => Buffer.from(data).includes('local-secret')));
  const [off, on] = json(files, 'conversation/turns.json');
  assert.equal(off.recording, 'off');
  assert.equal(on.recording, 'on');
  assert.equal(on.outcome, 'completed');
  assert.equal(on.final, 'done');
  for (const path of on.records) assert(files[path]);
  assert.deepEqual(
    requestBodies(files, '0002'),
    requests.slice(2),
  );
  assert.equal(
    json(files, 'api/responses/0002.json').findLast((e) => e.type === 'api.response').text,
    '[rua:completed] done',
  );
  assert(json(files, 'api/stream/0002.json').length);
});

function requestBodies(files, turn) {
  const blocks = json(files, json(files, 'session.json').blocks);
  return json(files, 'api/requests/' + turn + '.json').map(({ body }) =>
    Object.fromEntries(
      Object.entries(body).map(([name, ref]) => [
        name,
        ref.$blocks ? ref.$blocks.map((index) => blocks[index]) : blocks[ref.$block],
      ]),
    ),
  );
}

function json(files, path) {
  return JSON.parse(new TextDecoder().decode(files[path]));
}

test('Debug export shares camera frames and drops private model data and runtime handles', async () => {
  const { createTrace } = await import('../../src/create/debug.js');
  const { debugFile } = await import('../../src/create/debug-export.js');
  const chat = [];
  chat.binding = { id: 'A', connection: chat };
  const image = imageBytes({ data: png });
  chat.media = new Map([['/media/one.png', image.data]]);
  const debug = createTrace(chat);
  debug.record('turn.start');
  debug.record('tool.result', { output: 'key-of-stub', encrypted_content: 'opaque' });
  debug.record('rua.reply', { operation: 1 });
  const file = { ...image, type: 'file', providerOptions: { value: 'opaque' } };
  chat.push({
    photo: 'data:image/png;base64,' + png,
    debug,
    messages: [{ role: 'user', content: [file, { type: 'reasoning', text: 'opaque' }] }],
    calls: [],
  });
  const files = unpack(debugFile(chat, 'id', 'key-of-stub'));
  assert(
    !Object.values(files).some((data) => /key-of-stub|opaque/.test(Buffer.from(data).toString())),
  );
  const [turn] = json(files, 'conversation/turns.json');
  assert.equal(turn.recording, 'partial');
  assert.deepEqual(json(files, 'session.json').media, ['media/one.png']);
  assert.equal(Buffer.from(files['media/one.png']).toString('base64'), png);
  assert.equal(json(files, 'conversation/messages.json')[0].content[0].data.$media, turn.photo.$media);
  assert.equal(turn.photo.$media, 'media/one.png');
  assert.equal(json(files, 'tools/events/0001.json')[0].output, '[key]');
  assert.equal(json(files, 'rua/events/0001.json')[0].type, 'rua.reply');
});

test('Request blocks preserve changing context, incremental input, previews and branches', async () => {
  const { createTrace } = await import('../../src/create/debug.js');
  const { debugFile } = await import('../../src/create/debug-export.js');
  const original = Uint8Array.of(1, 2, 3);
  const preview = Uint8Array.of(1, 2, 4);
  const photo = { role: 'user', content: [{ type: 'file', data: preview, mediaType: 'image/jpeg' }] };
  const summary = { role: 'user', content: 'summary' };
  const chat = [{ calls: [], messages: [summary] }];
  chat.media = new Map([['/media/original.jpg', original], ['/media/result-1-a.txt', 'long result']]);
  const debug = createTrace(chat);
  chat[0].debug = debug;
  const before = Array(33).fill(photo);
  debug.snapshot(before);
  before.push(summary);
  debug.snapshot(before);
  debug.record('tool.result', { output: 'long result' });
  const trace = debug.model({ ...config, apiKey: 'secret-api-key' }, 'chat');
  const tools = [{ name: 'python', schema: { required: ['code'] } }];
  const image = { type: 'input_image', image_url: 'data:image/jpeg;base64,AQIE' };
  const goal = { role: 'user', content: [image, { type: 'text', text: 'look' }] };
  const base = { instructions: 'system '.repeat(500), tools, input: [goal] };
  const history = Array.from({ length: 65 }, (_, i) => ({ role: 'assistant', content: String(i) }));
  const bodies = [
    base,
    { input: history },
    { input: history.with(33, goal) },
    { ...base, input: [goal, { role: 'assistant', content: 'next' }, goal] },
    { ...base, input: [], previous_response_id: 'old-id' },
    { contents: [{ parts: [{ inlineData: { mimeType: 'image/jpeg', data: 'AQID' } }] }] },
    { messages: [{ content: [{ source: { type: 'base64', data: 'AQIE', media_type: 'image/jpeg' } }] }] },
  ];
  const send = async () => new Response();
  for (const body of bodies)
    await trace.fetch('https://example.org/model?key=secret-api-key', { body: JSON.stringify(body) }, send);
  const branch = chat.slice();
  branch.media = chat.media;
  const next = createTrace(branch);
  branch.push({ debug: next, calls: [] });
  await next.model(config, 'chat').fetch('https://example.org/model', { body: JSON.stringify(base) }, send);
  const files = unpack(debugFile(branch, 'id', 'secret-api-key'));
  const session = json(files, 'session.json');
  assert.equal(session.format, 'lite-agent-debug-v3');
  assert.equal(session.media.length, 3);
  assert(!Object.values(files).some((data) => Buffer.from(data).includes('secret-api-key')));
  const blocks = json(files, session.blocks);
  assert.equal(blocks.filter((entry) => entry === base.instructions).length, 1);
  assert.equal(blocks.filter((entry) => entry?.name === 'python').length, 1);
  assert.equal(blocks.filter((entry) => entry?.role === 'user').length, 1);
  const decoded = JSON.parse(JSON.stringify(requestBodies(files, '0001')), (_, value) =>
    value?.$media ? (value.prefix ?? '') + Buffer.from(files[value.$media]).toString('base64') : value,
  );
  assert.deepEqual(decoded, bodies);
  assert.deepEqual(requestBodies(files, '0002')[0], requestBodies(files, '0001')[0]);
  const [turn] = json(files, session.turns);
  assert.deepEqual(turn.contexts, [Array(33).fill(0), [...Array(33).fill(0), 1]]);
  assert.deepEqual(turn.context, [1]);
  const [result] = json(files, 'tools/events/0001.json');
  assert.equal(Buffer.from(files[result.output.$media]).toString(), 'long result');
});

test('Stream runs recover every fragment, timestamp and ID during and after a request', async (t) => {
  const { createTrace } = await import('../../src/create/debug.js');
  const { debugFile } = await import('../../src/create/debug-export.js');
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const chat = [{ calls: [] }];
  const debug = createTrace(chat);
  chat[0].debug = debug;
  const trace = debug.model({ ...config, apiKey: 'secret-api-key' }, 'chat');
  const body = { input: ['secret-api-key', { type: 'reasoning', text: 'private' }], apiKey: 'private' };
  await trace.fetch('https://example.org', { body: JSON.stringify(body) }, async () => new Response());
  const expected = [];
  function append(text, id) {
    now += 7;
    trace.part(id ? { type: 'tool-input-delta', id, delta: text } : { type: 'text-delta', text });
    expected.push({ time: now, text, toolCallId: id });
  }
  append('one', 'a');
  append('', 'a');
  append('two', 'b');
  append('three', 'a');
  const marker = debug.record('rua.stream', { code: 'run()' });
  function verify(completed) {
    const files = unpack(debugFile(chat, 'id', 'secret-api-key'));
    assert(!Object.values(files).some((data) => /secret-api-key|private/.test(Buffer.from(data).toString())));
    assert.deepEqual(requestBodies(files, '0001'), [{ input: ['[key]', null] }]);
    const streams = json(files, 'api/stream/0001.json');
    const responses = json(files, 'api/responses/0001.json');
    const actual = [], ids = [];
    for (const run of streams) {
      assert.equal(run.request, 1);
      const content = run.text.$response ? responses.find((e) => e.id === run.text.$response).text : run.text;
      let start = 0;
      for (let i = 0; i < run.parts.length; i += 2) {
        const end = start + run.parts[i + 1];
        actual.push({
          time: run.time + run.parts[i],
          text: content.slice(start, end),
          toolCallId: run.toolCallId,
        });
        ids.push(run.id + i / 2);
        start = end;
      }
      assert.equal(start, content.length);
    }
    assert.deepEqual(actual, expected);
    assert.deepEqual(ids, expected.map((_, i) => i + 4 + Number(i >= 4)));
    assert.equal(marker, 8);
    assert.equal(Boolean(streams.at(-1).text.$response), completed);
  }
  append('A');
  verify(false);
  append('\u{1F642}');
  append('B');
  trace.observe(Promise.resolve({ text: 'A\u{1F642}B', finishReason: 'stop' }));
  await Promise.resolve();
  debug.record('turn.end');
  verify(true);
});

test('Explicit conversation models override only the matching provider and survive a missing catalog', () => {
  const defaults = { ...config, context: 40000, threshold: 35000 };
  const chat = { modelChoice: { baseUrl: config.baseUrl, model: 'other' } };
  const meta = { supported_endpoint_types: ['anthropic'], context_length: 90000 };
  const catalog = new Map([['other', meta]]);
  const selected = conversationModel(chat, defaults, catalog);
  assert.equal(selected.model, 'other');
  assert.equal(protocol(selected), 'anthropic');
  assert.equal(contextBudget(selected, selected.metadata).context, 90000);
  assert.equal(selected.threshold, undefined);
  assert.equal(conversationModel([], defaults, catalog).model, config.model);
  assert.equal(conversationModel(chat, { ...defaults, model: 'new' }).model, 'other');
  assert.equal(conversationModel(chat, { ...defaults, baseUrl: 'https://else.example' }).model, config.model);
  assert.equal(conversationModel(chat, { ...defaults, model: 'other' }).context, 40000);
});

test('A context rejection before streaming recovers once without replaying the completed tool', async (t) => {
  let requests = 0;
  const state = setup(t, body => {
    if (!body.stream) return Response.json({
      model: config.model, choices: [{ index: 0, message: { role: 'assistant', content: 'write complete' }, finish_reason: 'stop' }],
    });
    requests++;
    if (requests === 1) return stream([call(1)], 'tool_calls');
    if (requests === 2) return Response.json({ error: { message: 'maximum context length exceeded' } }, { status: 400 });
    assert.match(JSON.stringify(body.messages), /write complete/);
    return stream('done');
  });
  await runLoop(state.options);
  assert.equal(state.item.final, 'done');
  assert.deepEqual(state.effects, ['id1']);
});
