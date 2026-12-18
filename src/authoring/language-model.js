import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { nativeProvider, reasoningParams } from './reasoning.js';
import { endpoint } from './api.js';

export async function languageModel(config) {
  const baseURL = endpoint(config, '').slice(0, -1);
  const options = { apiKey: config.apiKey, baseURL, fetch: (url, init) => fetch(url, { ...init, credentials: 'omit' }) };
  const { effort, model } = config;
  switch (nativeProvider(baseURL)) {
    case 'anthropic': {
      const { createAnthropic } = await import('@ai-sdk/anthropic');
      const provider = createAnthropic({ ...options, headers: { 'anthropic-dangerous-direct-browser-access': 'true' } });
      return { model: provider(model), providerOptions: effort ? { anthropic: {
        thinking: { type: effort === 'none' ? 'disabled' : 'adaptive' }, ...(effort !== 'none' && { effort }),
      } } : undefined };
    }
    case 'google': {
      const { createGoogleGenerativeAI } = await import('@ai-sdk/google');
      return { model: createGoogleGenerativeAI(options)(model), providerOptions: effort ?
        { google: { thinkingConfig: { thinkingLevel: effort } } } : undefined };
    }
    default: {
      const params = reasoningParams(config.effortMode, effort);
      const provider = createOpenAICompatible({ ...options, name: 'lite', transformRequestBody: body => ({ ...body, ...params }) });
      return { model: provider(model) };
    }
  }
}

export async function testNative(config, abortSignal) {
  const { generateText, tool, isStepCount } = await import('ai');
  const { z } = await import('zod');
  const result = await generateText({
    ...await languageModel(config), abortSignal, maxRetries: 0, stopWhen: isStepCount(2),
    prompt: 'Call check_connection exactly once, then confirm success.',
    tools: { check_connection: tool({ inputSchema: z.object({}), execute: () => true }) },
  });
  return result.steps[0].toolResults.length > 0;
}
