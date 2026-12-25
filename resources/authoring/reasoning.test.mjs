import assert from 'node:assert/strict';
import test from 'node:test';
import { generateText } from 'ai';
import { reasoningProfile, reasoningParams, protocol } from '../../src/authoring/reasoning.js';
import { listModels } from '../../src/authoring/api.js';
import { languageModel } from '../../src/authoring/language-model.js';

test('Deployment metadata overrides model defaults and respects unsupported capabilities', async () => {
  const config = { model: 'gpt-5.4', baseUrl: 'https://provider.example/v1' };
  for (const metadata of [
    { reasoning_efforts: ['low', 'high', 'high'] },
    { parameters: { reasoning_effort: { enum: ['low', 'high'] } } },
    { capabilities: { effort: { low: { supported: true }, medium: false, high: true } } },
    { reasoning: { efforts: [{ value: 'low' }, { effort: 'high' }] } },
  ])
    assert.deepEqual((await reasoningProfile(config, metadata)).levels, ['low', 'high']);
  assert.deepEqual((await reasoningProfile(config, { capabilities: { reasoning: false } })).levels, []);
  assert.deepEqual((await reasoningProfile({ ...config, model: 'unknown' })).levels, []);
});

test('Model SDK fallback and provider-specific wire parameters', async () => {
  for (const model of ['gpt-5.4', 'o3', 'claude-opus-4-6', 'gemini-3.1-pro-preview']) {
    assert((await reasoningProfile({ model })).levels.includes('high'), model);
  }
  assert.deepEqual(reasoningParams('qwen', 'enabled'), { enable_thinking: true });
  assert.deepEqual(reasoningParams('thinking', 'none'), { thinking: { type: 'disabled' } });
  assert.deepEqual(reasoningParams('deepseek', 'max'), {
    thinking: { type: 'enabled' },
    reasoning_effort: 'max',
  });
  assert.deepEqual(reasoningParams('router', 'high'), { reasoning: { effort: 'high' } });
  assert.deepEqual(reasoningParams('compatible', ''), {});
});

test('Native model catalogs and actual AI SDK requests use the correct endpoints and payloads', async (t) => {
  let url, body, catalog;
  t.mock.method(globalThis, 'fetch', async (target, init) => {
    url = String(target);
    if (!init.body) return Response.json(catalog);
    body = JSON.parse(init.body);
    return Response.json({ error: { message: 'Mock request captured' } }, { status: 400 });
  });
  for (const [baseUrl, model, endpoint, effort] of [
    ['https://api.anthropic.com', 'claude-opus-4-6', '/v1/messages', 'max'],
    [
      'https://generativelanguage.googleapis.com',
      'gemini-3.1-pro-preview',
      '/v1beta/models/gemini-3.1-pro-preview:generateContent',
      'high',
    ],
    ['https://api.example/v1', 'gpt-5.4', '/chat/completions', 'high'],
  ]) {
    const config = {
      model,
      baseUrl,
      effort,
      apiKey: 'mock',
      endpoints: model.startsWith('gpt') ? ['chat/completions'] : undefined,
    };
    catalog = model.startsWith('gemini')
      ? { models: [{ name: 'models/' + model, supportedGenerationMethods: ['generateContent'] }] }
      : { data: [{ id: model }] };
    const models = await listModels(config);
    assert(models.has(model));
    assert(url.endsWith('/models'));
    await assert.rejects(generateText({ ...(await languageModel(config)), maxRetries: 0, prompt: 'test' }));
    assert.equal(url, baseUrl + endpoint);
    if (model.startsWith('gemini')) assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, effort);
    else if (model.startsWith('claude')) assert.equal(body.output_config.effort, effort);
    else assert.equal(body.reasoning_effort, effort);
  }
});

test('Auto uses model families for broad gateway declarations and respects explicit protocols', () => {
  const gateway = {
    model: 'vendor/gpt-6.3-astra',
    baseUrl: 'https://vendor.example/v1',
    endpoints: ['anthropic', 'openai'],
  };
  assert.equal(protocol(gateway), 'responses');
  assert.equal(protocol({ ...gateway, protocol: 'chat' }), 'chat');
  assert.equal(protocol({ ...gateway, model: 'claude-opus-4-6' }), 'anthropic');
  assert.equal(protocol({ ...gateway, model: 'custom', endpoints: ['openai-responses'] }), 'responses');
  assert.equal(protocol({ ...gateway, endpoints: ['openai-chat-completions'] }), 'chat');
  assert.equal(protocol({ ...gateway, endpoints: ['generateContent'] }), 'google');
  assert.equal(protocol({ ...gateway, endpoints: ['gemini'], storeResponses: true }), 'interactions');
});
