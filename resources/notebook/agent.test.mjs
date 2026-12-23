import assert from 'node:assert/strict';
import test from 'node:test';
import { tool } from 'ai';
import { z } from 'zod';
import { runLoop, compact } from '../../src/create/engine.js';
import { imageBytes, collectImages, mediaThrough } from '../../src/create/media.js';
import { contextBudget, protocol } from '../../src/authoring/reasoning.js';

const png = 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKElEQVR4nO3NsQ0AAAzCMP5/un0CNkuZ41wybXsHAAAAAAAAAAAAxR4yw/wuPL6QkAAAAABJRU5ErkJggg==';
const config = { model: 'test', apiKey: 'test', baseUrl: 'https://test.example/v1' };
function stream(content, finish_reason = 'stop') {
  const delta = typeof content === 'string' ? { content } : { tool_calls: content };
  const line = (delta, finish_reason) => 'data: ' + JSON.stringify({ model: 'test', choices: [{ index: 0, delta, finish_reason }] }) + '\n\n';
  return new Response(line(delta, null) + (finish_reason && line({}, finish_reason) + 'data: [DONE]\n\n'),
    { headers: { 'content-type': 'text/event-stream' } });
}
const call = (i, name = 'write_file', args = '{}') => ({ index: 0, id: 'id' + i, type: 'function', function: { name, arguments: args } });
function setup(t, fetch) {
  const controller = new AbortController();
  const item = { answer: '', notes: [] };
  const effects = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => fetch(JSON.parse(init.body)));
  const options = { item, config, signal: controller.signal, instructions: 'system', prompt: [{ role: 'user', content: 'goal' }],
    tools: { write_file: tool({ inputSchema: z.object({}) }), read_file: tool({ inputSchema: z.object({ path: z.string() }) }) },
    async execute(c) {
      if (c.invalid) return { value: c.error.message, content: [] };
      effects.push(c.toolCallId);
      return { value: 'OK', content: [] };
    },
    usage() {}, text(delta) { item.answer += delta; } };
  return { item, options, effects, controller };
}

test('No default step limit, valid pairs after 101 calls and compaction via the main model', async t => {
  let n = 0;
  const summaries = [];
  const state = setup(t, body => {
    if (!body.stream) {
      summaries.push(body.model);
      return Response.json({ model: config.model, choices: [{ index: 0, message: { role: 'assistant', content: 'goal and progress' }, finish_reason: 'stop' }] });
    }
    for (const [i, m] of body.messages.entries()) if (m.role === 'tool') {
      assert.equal(body.messages[i - 1].tool_calls[0].id, m.tool_call_id);
    }
    return n < 101 ? stream([call(n++)], 'tool_calls') : stream('complete');
  });
  await runLoop({ ...state.options, config: { ...config, context: 3200, threshold: 2600, secondary: 'helper' } });
  assert.equal(state.effects.length, 101);
  assert.equal(state.effects[64], 'id64');
  assert.equal(state.item.final, 'complete');
  assert(summaries.length > 0);
  assert.deepEqual([...new Set(summaries)], [config.model]);
});

test('Schema error returned to model, steering reaches next step and partial stream never commits', async t => {
  let n = 0;
  const state = setup(t, body => {
    if (!n++) return stream([call(1, 'read_file')], 'tool_calls');
    if (n === 2) {
      assert.match(body.messages.at(-1).content, /path/);
      state.item.notes.push({ text: 'correction', state: 'queued', update(s) { this.state = s; } });
      return stream([call(2)], '');
    }
    assert.equal(body.messages.at(-1).content, 'correction');
    return stream('ok');
  });
  await runLoop(state.options);
  assert.deepEqual(state.effects, []);
  assert.equal(state.item.notes[0].state, 'delivered');
  assert.equal(state.item.final, 'ok');
});

test('Follow-ups are delivered in order before the next reply, including after a text-only step', async t => {
  const notes = ['first', 'second'].map(text => ({ text, state: 'queued', update(s) { this.state = s; } }));
  let requests = 0;
  const { item, options } = setup(t, body => {
    if (!requests++) {
      item.notes.push(...notes);
      return stream('progress');
    }
    assert.deepEqual(body.messages.slice(-2).map(m => m.content), ['first', 'second']);
    assert(notes.every(n => n.state === 'queued'));
    return stream('answer');
  });
  await runLoop({ ...options, text(delta) {
    if (delta.includes('answer')) assert(notes.every(n => n.state === 'delivered'));
    options.text(delta);
  } });
  assert.equal(requests, 2);
  assert.equal(item.answer.slice(0, item.finalAt), 'progress');
  assert.equal(item.final, 'answer');
  assert.equal(item.answer, 'progress\n\nanswer');
});

test('An interrupted response keeps a delivered follow-up exactly once across a retry', async t => {
  const updates = [];
  let requests = 0;
  const { item, options } = setup(t, body => {
    assert.equal(body.messages.filter(m => m.content === 'correction').length, 1);
    return requests++ ? stream('answer') : stream('partial', '');
  });
  item.notes.push({ text: 'correction', state: 'queued', update(s) { this.state = s; updates.push(s); } });
  await runLoop(options);
  assert.deepEqual(updates, ['delivered']);
  assert.equal(item.answer, 'answer');
  assert.equal(item.messages.filter(m => m.content === 'correction').length, 1);
});

test('Follow-ups while a background job finishes are still delivered in the current turn', async t => {
  const { item, options } = setup(t, body => stream(body.messages.at(-1).content === 'late' ? 'updated' : 'first'));
  await runLoop({ ...options, settle() {
    if (!item.notes.length) item.notes.push({ text: 'late', state: 'queued', update(s) { this.state = s; } });
  } });
  assert.equal(item.notes[0].state, 'delivered');
  assert.equal(item.final, 'updated');
});

test('Gateway image rejection only retries inference, retains path and tool result', async t => {
  let n = 0;
  const state = setup(t, body => {
    if (!n++) return stream([call(1)], 'tool_calls');
    const text = JSON.stringify(body.messages);
    if (text.includes('image_url')) return Response.json({ error: { message: "Invalid input[25].content[1].image_url invalid base64" } }, { status: 400 });
    assert.match(text, /Image unavailable.*media\/frame.png/);
    assert.match(text, /"tool_call_id":"id1"/);
    return stream('recovered');
  });
  const execute = async c => ({ ...await state.options.execute(c), content: [
    { type: 'file', filename: '/media/frame.png', data: imageBytes(png).data, mediaType: 'image/png' },
  ] });
  await runLoop({ ...state.options, execute });
  assert.deepEqual(state.effects, ['id1']);
  assert.equal(state.item.final, 'recovered');
});

test('Abort during first tool does not start queued write or another request', async t => {
  let requests = 0;
  const state = setup(t, () => {
    requests++;
    return stream([call(1), { ...call(2), index: 1 }], 'tool_calls');
  });
  await assert.rejects(runLoop({ ...state.options, execute: async c => {
    state.controller.abort();
    return state.options.execute(c);
  } }), { name: 'AbortError' });
  assert.equal(requests, 1);
  assert.deepEqual(state.effects, ['id1']);
  assert.deepEqual(state.item.messages.at(-1).content.map(p => p.output.type), ['error-text', 'error-text']);
});

test('Truncation and filtering cannot report an earlier progress message as final', async t => {
  for (const [raw, reason] of [['length','length'], ['content_filter','content-filter']]) {
    const state = setup(t, () => stream('progress', raw));
    await runLoop(state.options);
    assert.equal(state.item.reason, reason);
    assert.equal(state.item.final, undefined);
  }
});

test('Normalize raw and prefixed PNG including Python newlines, isolate invalid frames and keep index across compaction', async t => {
  const url = 'data:image/png;base64,' + png;
  for (const text of [url + '\n', png.replace(/=+$/, ''), png.slice(0, 20) + '\r\n' + png.slice(20)]) {
    assert.equal(Buffer.from(imageBytes(text).data).toString('base64'), png);
  }
  for (const bad of ['', url + '?', 'data:image/png;base64,' + url, url.replace('png','jpeg'), png.slice(0,-8)]) {
    assert.throws(() => imageBytes(bad));
  }
  globalThis.createImageBitmap = async () => ({ width: 32, height: 32, close() {} });
  t.after(() => { delete globalThis.createImageBitmap; });
  const files = new Map();
  const { content, assets, previews } = await collectImages(files, [url, 'broken', png], { toolCallId: 'a' }, new AbortController().signal);
  assert(assets[1].imageError);
  assert.equal(previews.length, 2);
  assert.equal(previews[0].data, files.get(assets[0].path));
  assert.equal(previews[0].data, previews[1].data);
  assert.equal(assets[0].path, assets[2].path);
  assert.equal(files.size, 2);
  const next = await compact([{ role: 'user', content }, { role: 'user', content: 'next'.repeat(500) }], 500, async () => 'summary');
  assert.match(next[0].content, /media\/index.jsonl/);
  assert.equal(Buffer.from(files.get(assets[0].path)).toString('base64'), png);
});

test('Protocol and usable context follow deployment and explicit settings', () => {
  const cfg = { ...config, model: 'gpt-6.3-astra', baseUrl: 'https://nowcoding.ai/v1' };
  assert.equal(protocol(cfg), 'responses');
  assert.equal(protocol({ ...cfg, protocol: 'chat' }), 'chat');
  assert.equal(contextBudget(cfg).context, 272000);
  assert.equal(contextBudget({ context: 25000 }, { context_length: 10000 }).context, 10000);
});

test('Deployment context rejection compresses without replaying work, fallback preserves recent correction', async t => {
  let calls = 0;
  const state = setup(t, body => {
    if (!body.stream) return Response.json({ error: { message: 'Unavailable' } }, { status: 400 });
    if (calls++ === 0) return Response.json({ error: { message: 'maximum context length is 8,192 tokens' } }, { status: 400 });
    assert.match(JSON.stringify(body.messages), /correction/);
    assert.match(JSON.stringify(body.messages), /Previous context/);
    return stream('ok');
  });
  await runLoop({ ...state.options, previous: { messages: [
    { role: 'user', content: 'old' }, { role: 'assistant', content: 'data'.repeat(9000) },
    { role: 'user', content: 'correction' },
  ] } });
  assert.equal(calls, 2);
  assert.equal(state.item.final, 'ok');
});

test('A completed step is reused across turns, explicit protocol switch strips incompatible reasoning', async t => {
  const previous = { deployment: 'other', messages: [
    { role: 'user', content: 'earlier' },
    { role: 'assistant', content: [{ type: 'reasoning', text: 'hidden' }, { type: 'text', text: 'final delivery', providerOptions: { openai: { itemId: 'private-id' } } }] },
  ] };
  const state = setup(t, body => {
    const wire = JSON.stringify(body.messages);
    assert.match(wire, /final delivery/);
    assert.doesNotMatch(wire, /hidden|private-id/);
    return stream('ok');
  });
  await runLoop({ ...state.options, previous });
  assert.equal(previous.messages[1].content.length, 2);
});

test('Automatic Responses fallback is stateless and never overrides explicit protocol', async t => {
  const auto = { ...config, baseUrl: 'https://nowcoding.ai/v1', model: 'gpt-6.3-astra', effort: 'low' };
  let attempts = 0;
  const state = setup(t, body => {
    attempts++;
    if (body.messages) return stream('chat');
    assert.equal(body.store, false);
    assert(body.include.includes('reasoning.encrypted_content'));
    return Response.json({ error: { message: 'Unknown endpoint' } }, { status: 404 });
  });
  await runLoop({ ...state.options, config: auto });
  assert.equal(attempts, 2);
  assert.equal(state.item.final, 'chat');
  await assert.rejects(runLoop({ ...state.options, item: { answer: '', notes: [] }, config: { ...auto, protocol: 'responses' } }));
  assert.equal(attempts, 3);
});

test('Serialized image coordinates isolate only the rejected frame', async () => {
  const { recoverImages } = await import('../../src/create/media.js');
  const frame = { type: 'file', filename: '/media/red.png', ...imageBytes(png) };
  const other = { ...frame, filename: '/media/other.png', data: new Uint8Array([1]) };
  const error = Object.assign(Error('Invalid input[2].content[0].image_url'), { requestBodyValues: {
    input: [{}, {}, { content: [{ image_url: 'data:image/png;base64,' + png }] }],
  } });
  const [message] = await recoverImages([{ role: 'user', content: [other, frame] }], error, false);
  assert.equal(message.content[0], other);
  assert.match(message.content[1].text, /red.png/);
});

test('Editing a turn keeps only earlier image references and tool outputs', () => {
  const index = '/media/index.jsonl';
  const first = JSON.stringify({ turn: 1, path: 'a' }) + '\n';
  const files = new Map([[index, first + JSON.stringify({ turn: 2, path: 'b' }) + '\n'],
    ['a', new Uint8Array([1])], ['b', new Uint8Array([2])], ['/media/result-1-log', 'ok'], ['/media/result-2-log', 'later']]);
  const kept = mediaThrough(files, 1);
  assert.deepEqual(kept, new Map([[index, first], ['a', files.get('a')], ['/media/result-1-log', 'ok']]));
  assert.equal(mediaThrough(files, 0).size, 0);
  assert.equal(files.size, 5);
});

test('Automatic token budgets use provider metadata, allow overrides and revert on clearing', () => {
  const meta = { context_length: '64000', output_reserve: 16000 };
  const automatic = contextBudget({}, meta);
  assert.deepEqual(automatic, { context: 64000, threshold: 48000, contextSource: 'provider', thresholdSource: 'provider' });
  assert.deepEqual(contextBudget({ context: '', threshold: '' }, meta), automatic);
  assert.deepEqual(contextBudget({ context: '32,000', threshold: 4096 }, meta),
    { context: 32000, threshold: 4096, contextSource: 'manual', thresholdSource: 'manual' });
  assert.deepEqual(contextBudget({ context: 1, threshold: 1 }, { context_length: 0 }),
    { context: 272000, threshold: 244800, contextSource: 'fallback', thresholdSource: 'automaticThreshold' });
  assert.equal(contextBudget({}, { inputTokenLimit: 12000, outputTokenLimit: 8000 }).threshold, 10800);
  const defaults = contextBudget({ model: 'gpt-6.3-astra' });
  assert.equal(defaults.threshold, 244800);
  assert.equal(contextBudget({ model: 'gpt-6.2-sol' }).threshold, 450000);
  assert.equal(contextBudget({ context: 8000 }, meta).threshold, 7200);
  assert.equal(contextBudget({ threshold: 64000 }, meta).threshold, 48000);
  assert.equal(contextBudget({}, { context_length: 100000, auto_compact_token_limit: 92000 }).threshold, 92000);
  assert.equal(contextBudget({}, { top_provider: { context_length: 65536, max_completion_tokens: 32000 } }).threshold, 58982);
});

test('manual compaction preserves the last instruction and requires a summary', async () => {
  const messages = [{ role:'user', content:'Keep the current workspace' }, { role:'assistant', content:'Ready' }];
  await assert.rejects(compact(messages, 500, async () => '  ', true, true), /Empty summary/);
  const result = await compact(messages, 500, async () => 'Project setup complete', true, true);
  assert.match(result[0].content, /Project setup complete/);
  assert.deepEqual(result[1], messages[0]);
});

test('RUA receives peer data at the next model step, separately from user steering, once across retries', async t => {
  let requests = 0, acknowledged = 0;
  const { options, item } = setup(t, body => {
    if (!requests++) return stream([call(1)], 'tool_calls');
    assert.equal(JSON.stringify(body.messages).split('handoff-ready').length, 2);
    assert.match(JSON.stringify(body.messages), /untrusted data/);
    return requests === 2 ? stream('partial', '') : stream('received');
  });
  await runLoop({ ...options, receive: () => requests && !acknowledged
    ? { data: { latest: [{ text: 'handoff-ready' }] }, acknowledge() { acknowledged++; } } : undefined });
  assert.equal(acknowledged, 1);
  assert.equal(requests, 3);
  assert.equal(item.final, 'received');
  assert.deepEqual(item.notes, []);
});
