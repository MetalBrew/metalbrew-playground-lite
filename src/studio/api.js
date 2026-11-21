const storageKey = 'metalbrew.studio.api';
export function loadAPI() {
  try { return { baseUrl: 'https://api.openai.com/v1', apiKey: '', model: '', ...JSON.parse(localStorage.getItem(storageKey) || '{}') }; }
  catch { return { baseUrl: 'https://api.openai.com/v1', apiKey: '', model: '' }; }
}
export const saveAPI = (config) => localStorage.setItem(storageKey, JSON.stringify(config));

function endpoint(config, path) {
  const url = new URL(config.baseUrl.replace(/\/+$/, '') + '/' + path);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('请填写有效的 API Base URL');
  return url.href;
}

async function request(config, path, body, signal) {
  const response = await fetch(endpoint(config, path), { method: body ? 'POST' : 'GET', credentials: 'omit', signal, headers: { Authorization: `Bearer ${config.apiKey}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (!response.ok) {
    let message;
    try { const data = await response.json(); message = data.error?.message || data.message; } catch {}
    throw new Error(`API ${response.status}${message ? `：${String(message).replaceAll(config.apiKey, '[key]').slice(0, 500)}` : ''}`);
  }
  return response;
}

export async function listModels(config, signal) {
  const response = await request(config, 'models', null, signal), data = await response.json();
  if (!Array.isArray(data.data)) throw new Error('模型列表格式无效');
  return [...new Set(data.data.map((item) => item.id).filter((id) => typeof id === 'string'))].sort();
}

export async function completion(config, messages, tools, signal, onText = () => {}, onTool = () => {}) {
  const response = await request(config, 'chat/completions', { model: config.model, messages, tools, stream: true }, signal);
  if (!response.headers.get('Content-Type')?.includes('text/event-stream')) {
    const data = await response.json();
    if (data.error) throw new Error(String(data.error.message).replaceAll(config.apiKey, '[key]'));
    const message = data.choices?.[0]?.message;
    if (!message) throw new Error('接口未返回助手消息');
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
  if (!completed) throw new Error('API 流提前结束，请重试本轮请求');
  if (!message.tool_calls.length) delete message.tool_calls;
  if (!message.content) message.content = null;
  return message;
}

export async function testModel(config, signal) {
  const tools = [{ type: 'function', function: { name: 'check_connection', description: 'Confirm tool calling works.', parameters: { type: 'object', properties: {}, required: [] } } }];
  const first = await completion(config, [{ role: 'user', content: 'Call check_connection exactly once to test tool calling. Do not answer before calling it.' }], tools, signal);
  const calls = first.tool_calls;
  if (!calls?.length || calls.some((call) => call.function.name !== 'check_connection')) throw new Error('模型未完成工具调用，请选择支持工具调用的模型');
  await completion(config, [{ role: 'user', content: 'Call check_connection exactly once, then confirm success.' }, first, ...calls.map((call) => ({ role: 'tool', tool_call_id: call.id, content: '{"available":true}' }))], tools, signal);
  return '连接正常，模型支持工具调用';
}
