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
    case 'interactions':
    case 'google': {
      const { createGoogleGenerativeAI } = await import('@ai-sdk/google');
      const provider = createGoogleGenerativeAI(options);
      if (protocol(config) === 'interactions')
        return {
          model: provider.interactions(model),
          providerOptions: { google: { store: false, thinkingLevel: effort || undefined } },
        };
      return {
        model: provider(model),
        providerOptions: effort ? { google: { thinkingConfig: { thinkingLevel: effort } } } : undefined,
      };
    }
    default: {
      const { createOpenAICompatible } = await import('@ai-sdk/openai-compatible');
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
