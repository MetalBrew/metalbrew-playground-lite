import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { protocol, reasoningParams } from './reasoning.js';
import { endpoint } from './endpoint.js';

export async function languageModel(config, transport = fetch) {
  const baseURL = endpoint(config, '').slice(0, -1);
  const options = {
    apiKey: config.apiKey,
    baseURL,
    fetch: (url, init) => transport(url, { ...init, credentials: 'omit' }),
  };
  const { effort, model } = config;
  switch (protocol(config)) {
    case 'responses': {
      const { createOpenAI } = await import('@ai-sdk/openai');
      return {
        model: createOpenAI(options).responses(model),
        providerOptions: {
          openai: {
            store: false,
            include: ['reasoning.encrypted_content'],
            reasoningEffort: effort || undefined,
          },
        },
      };
    }
    case 'anthropic': {
      const { createAnthropic } = await import('@ai-sdk/anthropic');
      const provider = createAnthropic({
        ...options,
        headers: { 'anthropic-dangerous-direct-browser-access': 'true' },
      });
      return {
        model: provider(model),
        providerOptions: effort
          ? {
              anthropic: {
                thinking: { type: effort === 'none' ? 'disabled' : 'adaptive' },
                ...(effort !== 'none' && { effort }),
              },
            }
          : undefined,
      };
    }
    case 'google': {
      const { createGoogleGenerativeAI } = await import('@ai-sdk/google');
      return {
        model: createGoogleGenerativeAI(options)(model),
        providerOptions: effort ? { google: { thinkingConfig: { thinkingLevel: effort } } } : undefined,
      };
    }
    default: {
      const params = reasoningParams(config.effortMode, effort);
      const provider = createOpenAICompatible({
        ...options,
        name: 'lite',
        transformRequestBody: (body) => ({ ...body, ...params }),
      });
      return { model: provider(model) };
    }
  }
}

export async function probeModel(config, abortSignal) {
  const { streamText, tool, isStepCount } = await import('ai');
  const { z } = await import('zod');
  const start = performance.now();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'red';
  ctx.fillRect(0, 0, 64, 64);
  const result = streamText({
    ...(await languageModel(config)),
    abortSignal,
    maxRetries: 0,
    stopWhen: isStepCount(2),
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: 'Call check_connection once with the image color in English. After the tool returns reply OK.',
          },
          { type: 'file', mediaType: 'image/png', data: canvas.toDataURL().split(',')[1] },
        ],
      },
    ],
    tools: {
      check_connection: tool({ inputSchema: z.object({ color: z.string() }), execute: ({ color }) => color }),
    },
    onError() {},
  });
  for await (const part of result.fullStream) if (part.type === 'error') throw part.error;
  const steps = await result.steps;
  const last = steps.at(-1);
  if (!steps[0]?.toolResults.length || last.finishReason !== 'stop' || !last.text) return;
  return {
    protocol: protocol(config),
    model: last.response.modelId,
    stream: true,
    tools: true,
    image: /red/i.test(steps[0].toolResults[0].output),
    cached: last.usage.inputTokenDetails?.cacheReadTokens,
    ms: Math.round(performance.now() - start),
    request: last.response.headers?.['x-request-id'],
  };
}
