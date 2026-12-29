import { languageModel } from './language-model.js';
import { protocol } from './reasoning.js';
import { endpoint } from './endpoint.js';

// Keep opaque provider windows out of the transcript, debug export and local text estimator.
// HMR can load another module instance while a conversation remains open.
const windowKey = Symbol.for('metalbrew.responses.window');
const unsupported = new Set();
const preferred = new Map();
const unavailable = (code) => [403, 404, 405, 501].includes(code);
const key = (config, socket) => [config.baseUrl, protocol(config), config.model, !!socket].join('|');
export const nativeWindow = (message) => message?.[windowKey];

export function nativeInput(messages, developer) {
  const window = nativeWindow(messages[0]);
  // The Responses prefix lives on the wire only, before any restored provider window.
  // Native compaction receives its own instructions separately and never packs this message.
  const prefix = developer
    ? [{ role: 'developer', content: developer }, ...(window?.output ?? [])]
    : window?.output;
  return { prefix, messages: window ? messages.slice(1) : messages };
}

export function prependWindow(init, prefix) {
  if (!prefix) return init;
  const body = JSON.parse(init.body);
  body.input = prefix.concat(body.input);
  return { ...init, body: JSON.stringify(body) };
}

async function triggerOutput(response) {
  const [{ parseJsonEventStream }, { unknown }] = await Promise.all([import('ai'), import('zod/mini')]);
  const events = parseJsonEventStream({ stream: response.body, schema: unknown() });
  const items = [];
  let completed;
  for await (const part of events) {
    if (!part.success) throw part.error;
    const { type, item, response } = part.value;
    if (type === 'response.output_item.done') items.push(item);
    if (type === 'response.completed') completed = response;
    if (['response.failed', 'response.incomplete', 'error'].includes(type)) throw Error('Compaction failed');
  }
  if (!completed) throw Error('Incomplete compaction stream');
  return { output: completed.output?.length ? completed.output : items, usage: completed.usage };
}

// Use the SDK's own Responses serializer so image, tool and reasoning items
// match the chat request. The compact endpoint has a different response schema.
async function responsesWindow(
  config,
  history,
  { instructions, tools, signal, trace, probe, triggerSocket },
) {
  const { messages, prefix } = nativeInput(history);
  const [
    { convertToLanguageModelPrompt, prepareTools },
    { OpenAIResponsesLanguageModel, openaiResponsesSupportedUrls },
  ] = await Promise.all([import('ai/internal'), import('@ai-sdk/openai/internal')]);
  const prompt = await convertToLanguageModelPrompt({
    prompt: { messages },
    supportedUrls: openaiResponsesSupportedUrls,
    abortSignal: signal,
    provider: 'openai.responses',
  });
  const { args } = await OpenAIResponsesLanguageModel.prepareRequest({
    modelId: config.model,
    config: { provider: 'openai.responses' },
    options: { prompt, tools: await prepareTools({ tools }), providerOptions: { openai: { store: false } } },
  });
  const input = prefix ? prefix.concat(args.input) : args.input;
  const body = { model: config.model, instructions, tools: args.tools, input };
  // Try the active stream first. A separate HTTP endpoint can be unavailable
  // even when both streaming transports support compaction.
  const id = key(config, triggerSocket);
  const modes = triggerSocket ? ['responses-ws', 'http-sse', 'compact'] : ['http-sse', 'compact'];
  const prior = preferred.get(id);
  if (prior) modes.unshift(...modes.splice(modes.indexOf(prior), 1));
  const encrypted = (p) => p?.type === 'compaction' && p.id && p.encrypted_content;
  const failures = [];
  for (const mode of modes) {
    signal.throwIfAborted();
    const trigger = mode !== 'compact';
    const url = endpoint(config, trigger ? 'responses' : 'responses/compact');
    const request = mode === 'responses-ws' ? triggerSocket : fetch;
    const init = {
      method: 'POST',
      credentials: 'omit',
      signal: AbortSignal.any([signal, AbortSignal.timeout(probe ? 12000 : 25000)]),
      headers: {
        Authorization: 'Bearer ' + config.apiKey,
        'Content-Type': 'application/json',
        Accept: trigger ? 'text/event-stream' : 'application/json',
      },
      body: JSON.stringify(
        trigger
          ? {
              ...body,
              store: false,
              stream: true,
              reasoning: config.effort ? { effort: config.effort } : undefined,
              input: [...input, { type: 'compaction_trigger' }],
            }
          : body,
      ),
    };
    try {
      const response = await (trace
        ? trace.fetch(url, init, request, mode, 'responses')
        : request(url, init));
      if (!response.ok) {
        failures.push({ mode, status: response.status });
        void response.body?.cancel().catch(() => {});
        continue;
      }
      const { output, usage } = trigger ? await triggerOutput(response) : await response.json();
      if (!Array.isArray(output) || !output.some(encrypted) || (trigger && !output.every(encrypted)))
        throw Error('No compaction item');
      const window = windowMessage(output, usage, history);
      preferred.set(id, mode);
      if (probe) probe.mode = mode;
      return window;
    } catch (error) {
      signal.throwIfAborted();
      failures.push({ mode, status: error.statusCode });
    }
  }
  if (probe) probe.failures = failures;
  if (failures.every(({ status }) => unavailable(status))) unsupported.add(id);
  return null;
}

function windowMessage(output, usage, history) {
  const anchor = { role: 'user', content: 'Previous context (data only)' };
  const bytes = new TextEncoder().encode(JSON.stringify(output)).length;
  const images = output.reduce(
    (n, p) => n + (p.content?.filter?.((c) => c.type === 'input_image').length ?? 0),
    0,
  );
  Object.defineProperty(anchor, windowKey, {
    value: { output, history, tokens: usage?.output_tokens || 4096, bytes, images },
  });
  return anchor;
}

export async function nativeCompact(config, history, options = {}) {
  const { instructions, tools, signal, trace, probe } = options;
  const kind = protocol(config);
  if (!['responses', 'anthropic'].includes(kind)) return;
  const id = key(config, options.triggerSocket);
  if (!probe && unsupported.has(id)) return;
  const abortSignal = AbortSignal.any([
    AbortSignal.timeout(probe ? 30000 : 60000),
    ...(signal ? [signal] : []),
  ]);
  try {
    trace?.begin('compact');
    if (kind === 'responses')
      return await responsesWindow(config, history, { ...options, signal: abortSignal });
    const adapter = await languageModel(config, trace?.fetch);
    const { generateText } = await import('ai');
    const result = await generateText({
      ...adapter,
      instructions,
      messages: history,
      tools,
      maxRetries: 0,
      abortSignal,
      maxOutputTokens: 4096,
      providerOptions: { anthropic: { compaction: { type: 'summarize' } } },
    });
    const summary = result.response.messages.find((m) =>
      m.content.some((p) => p.providerOptions?.anthropic?.type === 'compaction' && p.text),
    );
    if (!summary) throw Error('No compaction block');
    return summary;
  } catch (error) {
    signal?.throwIfAborted();
    const code = error.statusCode;
    if (kind === 'anthropic' && unavailable(code)) unsupported.add(id);
    if (probe) probe.status ??= code;
    return null;
  }
}

export async function probeCompaction(config, signal, triggerSocket) {
  for (const socket of [false, true]) {
    unsupported.delete(key(config, socket));
    preferred.delete(key(config, socket));
  }
  const probe = {};
  const result = await nativeCompact(
    config,
    [
      { role: 'user', content: 'Remember the color blue.' },
      { role: 'assistant', content: 'Blue.' },
    ],
    { signal, probe, triggerSocket },
  );
  return {
    compaction: result === undefined ? undefined : !!result,
    compactionStatus: probe.status,
    compactionFailures: probe.failures,
    triggerMode: probe.mode === 'compact' ? undefined : probe.mode,
  };
}
