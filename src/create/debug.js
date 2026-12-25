import { protocol } from '../authoring/reasoning.js';

// Edited conversations share earlier turns. Diagnostics never enter the model history.
const pools = new WeakMap();
export function createTrace(chat, active, apiActive = active) {
  const events = [];
  let recording = apiActive() ? 'partial' : 'off';
  function record(type, data) {
    if (!(type.startsWith('api.') ? apiActive() : active())) return;
    const id = events.length + 1;
    if (type === 'turn.end' && apiActive()) recording = 'on';
    events.push({ id, time: Date.now(), type, ...data });
    return id;
  }
  function model(config, purpose) {
    if (!apiActive()) return;
    if (!pools.has(chat)) pools.set(chat, new Map());
    return modelTrace({ record, strings: pools.get(chat), active: apiActive }, config, purpose);
  }
  function ruaReply(operation, reply) {
    if (!active()) return;
    const views =
      reply.views &&
      Object.fromEntries(
        Object.entries(reply.views).map(([id, { rgb, jpeg, depth, ...meta }]) => [id, meta]),
      );
    record('rua.reply', { operation, json: reply.json, frame: reply.frame, views });
  }
  function vision({ op, id, width, height, params }) {
    record('rua.vision', { op, model: id, width, height, params });
  }
  return { events, record, model, ruaReply, vision, get recording() { return recording; } };
}

export const privateField =
  /^(?:authorization|x-api-key|api[_-]?key|access_token|cookie|encrypted_content|reasoning_content|thoughtSignature|thought_signature|signature)$/i;

export function redact(value, key) {
  if (!key) return value;
  if (value === key) return '[key]';
  return key.length > 6 ? value.replaceAll(key, '[key]') : value;
}

function requestBody(body, strings, key) {
  try {
    return JSON.parse(body, (name, value) => {
      if (
        privateField.test(name) ||
        value?.thought === true ||
        ['reasoning', 'thinking', 'redacted_thinking'].includes(value?.type)
      )
        return undefined;
      if (typeof value !== 'string') return value;
      // Repeated history can carry the same camera frames in dozens of consecutive requests.
      if (value.length > 1024 && strings.has(value)) return strings.get(value);
      const clean = redact(value, key);
      if (value.length > 1024 && clean === value) strings.set(value, clean);
      return clean;
    });
  } catch {
    return { unavailable: 'Non-JSON request' };
  }
}

// One adapter per independent caller. Title generation can overlap the main stream.
function modelTrace({ record, strings, active }, config, purpose) {
  let request, first;
  return {
    begin(kind) {
      request = undefined;
      purpose = kind;
    },
    fetch(url, init, send = fetch, transport, activeProtocol) {
      if (!active()) return send(url, init);
      const sent = Date.now();
      const response = send(url, init);
      const { origin, pathname } = new URL(url);
      request = record('api.request', {
        time: sent,
        transport,
        purpose,
        model: config.model,
        protocol: activeProtocol ?? protocol(config),
        effort: config.effort,
        method: init.method,
        url: redact(origin + pathname, config.apiKey),
        body: requestBody(init.body, strings, config.apiKey),
      });
      first = true;
      response.then(
        (result) => {
          record('api.headers', {
            request,
            status: result.status,
            requestId: result.headers.get('x-request-id') ?? result.headers.get('request-id'),
          });
        },
        (error) => {
          record('api.networkError', { request, error: redact(String(error), config.apiKey) });
        },
      );
      return response;
    },
    part(part) {
      if (!request || !active()) return;
      if (first && (part.type.endsWith('-delta') || part.type === 'tool-call')) {
        first = false;
        record('api.firstOutput', { request, kind: part.type });
      }
      if (part.type === 'text-delta') record('api.text', { request, text: part.text });
      if (part.type === 'tool-input-delta')
        record('api.toolDelta', { request, toolCallId: part.id, text: part.delta });
      if (part.type === 'tool-input-start')
        record('api.toolInput', { request, toolCallId: part.id, name: part.toolName });
    },
    videoResponse(data) {
      if (!active() || !data) return;
      record('api.response', {
        request,
        responseId: data.id,
        model: data.model,
        usage: data.usage,
        output: data.output?.filter?.((entry) => entry.type !== 'reasoning'),
      });
    },
    observe(promise) {
      promise.then(
        (result) => {
          if (!request || !active()) return;
          const { response, finishReason, usage, text, toolCalls } = result;
          record('api.response', {
            request,
            responseId: response?.id,
            model: response?.modelId,
            finishReason,
            usage,
            text,
            toolCalls: toolCalls?.map(({ toolCallId, toolName, input, invalid, providerExecuted }) => ({
              toolCallId,
              toolName,
              input,
              invalid,
              providerExecuted,
            })),
          });
        },
        (error) => {
          record('api.error', {
            request,
            purpose,
            error: redact(String(error?.message || error), config.apiKey),
          });
        },
      );
    },
  };
}
