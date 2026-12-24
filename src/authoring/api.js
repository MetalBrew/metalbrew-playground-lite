import { endpoint } from './endpoint.js';
import { protocol } from './reasoning.js';
import { msg } from '../locales/index.js';
export { loadAPI, saveAPI } from './api-config.js';

const preferredModel = 'gpt-6.3-astra';
export const selectModel = (models) => (models.includes(preferredModel) ? preferredModel : models[0] || '');

async function request(config, path, signal, body) {
  const native = protocol(config);
  const headers =
    native === 'anthropic'
      ? {
          'x-api-key': config.apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        }
      : native === 'google'
        ? { 'x-goog-api-key': config.apiKey }
        : { Authorization: 'Bearer ' + config.apiKey };
  if (body) headers['Content-Type'] = 'application/json';
  const transport = config.trace?.fetch ?? fetch;
  const response = await transport(endpoint(config, path), {
    method: body ? 'POST' : 'GET',
    credentials: 'omit',
    signal,
    headers,
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const message = data?.error?.message || data?.message;
    throw new Error(
      `API ${response.status}${message ? ` · ${String(message).replaceAll(config.apiKey, '[key]').slice(0, 500)}` : ''}`,
    );
  }
  return response;
}

export async function listModels(config, signal) {
  const response = await request(config, 'models', signal);
  const json = await response.json();
  const data =
    json?.data ??
    json?.models
      ?.filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
      .map((m) => ({ ...m, id: m.name.replace(/^models\//, '') }));
  if (!Array.isArray(data)) throw new Error(msg.api.invalidList);
  return new Map(data.filter((item) => typeof item.id === 'string').map((item) => [item.id, item]));
}

export async function responses(config, body, signal) {
  const response = await request(config, 'responses', signal, {
    model: config.model,
    store: false,
    reasoning: config.model === preferredModel ? { effort: 'low' } : undefined,
    ...body,
  });
  const data = await response.json();
  const output = data?.output;
  config.trace?.videoResponse(data);
  if (!Array.isArray(output)) throw new Error(msg.api.noMessage);
  return output;
}

export async function testModel(config, signal) {
  const { probeModel } = await import('./language-model.js');
  const result = await probeModel(config, signal);
  if (!result) throw Error(msg.api.incompleteTool);
  return result;
}
