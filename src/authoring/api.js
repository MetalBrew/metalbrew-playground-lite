import { nativeProvider } from './reasoning.js';
import { msg } from '../locales/index.js';
export { loadAPI, saveAPI } from './api-config.js';

const preferredModel = 'gpt-6.3-astra';
export const selectModel = (models) => models.includes(preferredModel) ? preferredModel : models[0] || '';

export function endpoint(config, path) {
  const url = new URL(config.baseUrl);
  const native = nativeProvider(url);
  if (url.pathname === '/' && native) url.pathname = native === 'google' ? '/v1beta' : '/v1';
  url.pathname = url.pathname.replace(/\/+$/, '') + '/' + path;
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error(msg.api.invalidUrl);
  return url.href;
}

async function request(config, path, signal, body) {
  const native = nativeProvider(config.baseUrl);
  const headers = native === 'anthropic' ? { 'x-api-key': config.apiKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }
    : native === 'google' ? { 'x-goog-api-key': config.apiKey } : { Authorization: 'Bearer ' + config.apiKey };
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(endpoint(config, path), {
    method: body ? 'POST' : 'GET', credentials: 'omit', signal, headers, body: JSON.stringify(body),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const message = data?.error?.message || data?.message;
    throw new Error(`API ${response.status}${message ? ` · ${String(message).replaceAll(config.apiKey, '[key]').slice(0, 500)}` : ''}`);
  }
  return response;
}

export async function listModels(config, signal) {
  const response = await request(config, 'models', signal);
  const json = await response.json();
  const data = json?.data ?? json?.models?.filter(m => m.supportedGenerationMethods?.includes('generateContent'))
    .map(m => ({ ...m, id: m.name.replace(/^models\//, '') }));
  if (!Array.isArray(data)) throw new Error(msg.api.invalidList);
  return new Map(data.filter(item => typeof item.id === 'string').map(item => [
    item.id, item,
  ]));
}

export async function responses(config, body, signal) {
  const response = await request(config, 'responses', signal, {
    model: config.model, store: false,
    reasoning: config.model === preferredModel ? { effort: 'low' } : undefined,
    ...body,
  });
  const output = (await response.json())?.output;
  if (!Array.isArray(output)) throw new Error(msg.api.noMessage);
  return output;
}

export async function completion(config, messages, tools, signal, onText = () => {}, onTool = () => {}) {
  const reasoning_effort = config.model === preferredModel ? 'low' : undefined;
  const response = await request(config, 'chat/completions', signal, { model: config.model, reasoning_effort, messages, tools, stream: true });
  if (!response.headers.get('Content-Type')?.includes('text/event-stream')) {
    const data = await response.json();
    if (data.error) throw new Error(String(data.error.message).replaceAll(config.apiKey, '[key]'));
    const message = data.choices?.[0]?.message;
    if (!message) throw new Error(msg.api.noMessage);
    onText(message.content || '');
    message.tool_calls?.forEach(onTool);
    return message;
  }
  const reader = response.body.getReader(), decoder = new TextDecoder();
  const message = { role: 'assistant', content: '', tool_calls: [] };
  let buffer = '', completed = false;
  function event(block) {
    const payload = block.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
    if (!payload) return;
    if (payload === '[DONE]') { completed = true; return; }
    const value = JSON.parse(payload);
    if (value.error) throw new Error(String(value.error.message).replaceAll(config.apiKey, '[key]'));
    const choice = value.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason) completed = true;
    const delta = choice.delta || {};
    if (delta.content) { message.content += delta.content; onText(delta.content); }
    for (const call of delta.tool_calls || []) {
      const item = message.tool_calls[call.index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } };
      if (call.id) item.id += call.id;
      if (call.function?.name) item.function.name += call.function.name;
      if (call.function?.arguments) item.function.arguments += call.function.arguments;
      onTool(item, call.index);
    }
  }
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) { buffer += decoder.decode(); if (buffer.trim()) event(buffer); break; }
      buffer += decoder.decode(value, { stream: true }); buffer = buffer.replace(/\r\n/g, '\n');
      let index;
      while ((index = buffer.indexOf('\n\n')) >= 0) { event(buffer.slice(0, index)); buffer = buffer.slice(index + 2); }
    }
  } finally { reader.releaseLock(); }
  if (!completed) throw new Error(msg.api.streamEnded);
  if (!message.tool_calls.length) delete message.tool_calls;
  if (!message.content) message.content = null;
  return message;
}

export async function testModel(config, signal) {
  if (nativeProvider(config.baseUrl)) {
    const { testNative } = await import('./language-model.js');
    if (!await testNative(config, signal)) throw Error(msg.api.incompleteTool);
    return msg.api.connected;
  }
  const tools = [{ type: 'function', function: { name: 'check_connection', description: 'Confirm tool calling works.', parameters: { type: 'object', properties: {}, required: [] } } }];
  const first = await completion(config, [{ role: 'user', content: 'Call check_connection exactly once to test tool calling. Do not answer before calling it.' }], tools, signal);
  const calls = first.tool_calls;
  if (!calls?.length || calls.some((call) => call.function.name !== 'check_connection')) throw new Error(msg.api.incompleteTool);
  await completion(config, [{ role: 'user', content: 'Call check_connection exactly once, then confirm success.' }, first, ...calls.map((call) => ({ role: 'tool', tool_call_id: call.id, content: '{"available":true}' }))], tools, signal);
  return msg.api.connected;
}
