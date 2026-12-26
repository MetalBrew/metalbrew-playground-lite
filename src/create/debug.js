import { protocol } from '../authoring/reasoning.js';
import { fromBase64 } from '../authoring/base64.js';

const pools = new WeakMap();

export function createTrace(conversation) {
  // Editing keeps earlier turns. They must not pin the discarded branch or its media.
  const owner = new WeakRef(conversation);
  const events = [];
  const contexts = [];
  let sequence = 0;
  let recording = 'partial';
  function record(type, data) {
    const id = ++sequence;
    if (type === 'turn.end') recording = 'on';
    const previous = events.at(-1);
    if (
      type === 'api.response' &&
      previous?.type === 'api.text' &&
      previous.request === data.request &&
      previous.text === data.text
    ) {
      previous.text = { $response: id };
    }
    events.push({ id, time: Date.now(), type, ...data });
    return id;
  }
  function delta(type, request, text, toolCallId) {
    let run = events.at(-1);
    if (run?.type !== type || run.request !== request || run.toolCallId !== toolCallId || !run.parts) {
      record(type, { request, toolCallId, text: '', parts: [] });
      run = events.at(-1);
    } else sequence++;
    run.parts.push(run.parts.length ? Date.now() - run.time : 0, text.length);
    run.text += text;
  }
  function model(config, purpose) {
    const chat = owner.deref() ?? [];
    if (!pools.has(chat)) {
      pools.set(chat, { blocks: new Map(), frames: new Map(), lists: new Map(), media: byteIndex() });
    }
    return modelTrace({ record, delta, chat, pool: pools.get(chat) }, config, purpose);
  }
  function ruaReply(operation, reply) {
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
  return {
    events,
    contexts,
    snapshot(messages) {
      contexts.push(history(messages, (value) => value, contexts.at(-1)));
    },
    record,
    model,
    ruaReply,
    vision,
    get recording() {
      return recording;
    },
  };
}

export const privateField =
  /^(?:authorization|x-api-key|api[_-]?key|access_token|cookie|encrypted_content|reasoning_content|thoughtSignature|thought_signature|signature|providerOptions|providerMetadata)$/i;

const privatePart = (value) =>
  value?.thought === true || ['reasoning', 'thinking', 'redacted_thinking'].includes(value?.type);

export function redact(value, key) {
  if (!key) return value;
  if (value === key) return '[key]';
  return key.length > 6 ? value.replaceAll(key, '[key]') : value;
}

// Keep only one copy of a frame, including when the model receives a smaller preview.
export function byteIndex() {
  const buckets = new Map();
  const known = new WeakSet();
  return (bytes) => {
    if (known.has(bytes)) return bytes;
    const size = bytes.length;
    if (!buckets.has(size)) buckets.set(size, []);
    const bucket = buckets.get(size);
    next: for (const candidate of bucket) {
      for (let i = size - 1; i >= 0; i--) if (bytes[i] !== candidate[i]) continue next;
      return candidate;
    }
    known.add(bytes);
    bucket.push(bytes);
    return bytes;
  };
}

export class TraceMedia {
  constructor(bytes, prefix, mime) {
    this.bytes = bytes;
    // A sliced prefix can otherwise keep the entire serialized request alive.
    this.prefix = prefix && [...prefix].join('');
    this.mime = mime && [...mime].join('');
  }
}

export function inlineMedia(name, value, parent, index) {
  const prefix = /^data:([^;,]+);base64,(?=.)/.exec(value);
  if (!prefix && !(name === 'data' && (parent.type === 'base64' || parent.mimeType))) return;
  try {
    const bytes = fromBase64(prefix ? value.slice(prefix[0].length) : value);
    return new TraceMedia(index(bytes), prefix?.[0], prefix?.[1] ?? parent.mimeType ?? parent.media_type);
  } catch {
    // A malformed data URL is still part of the request.
  }
}

// Histories usually grow by just a few entries. Share unchanged runs of references
// without chaining a request to its predecessors (a chat may be branched).
function history(values, block, previous) {
  const chunks = [];
  for (let start = 0; start < values.length; start += 32) {
    const last = previous?.[chunks.length];
    const next = [];
    for (let i = start; i < Math.min(start + 32, values.length); i++) next.push(block(values[i] ?? null));
    chunks.push(last?.length === next.length && next.every((v, i) => v === last[i]) ? last : next);
  }
  return chunks;
}

function requestBody(body, { blocks, frames, lists, media }, chat, key) {
  let indexed = false;
  function index(bytes) {
    if (!indexed) {
      indexed = true;
      for (const value of chat.media?.values() ?? []) if (value instanceof Uint8Array) media(value);
      for (const message of chat.at(-1)?.messages ?? []) {
        if (!Array.isArray(message.content)) continue;
        for (const part of message.content) if (part.data instanceof Uint8Array) media(part.data);
      }
    }
    return media(bytes);
  }
  // Intern each message/schema independently. A serialized block is both the lookup
  // key and the stored value, so the pool never holds a second parsed message tree.
  const binary = new WeakSet();
  function block(value) {
    if (binary.has(value)) {
      // Record the locations too, so ordinary values cannot alias media references.
      const locations = [];
      let position = 0;
      const json = JSON.stringify(value, (_, entry) => {
        position++;
        if (!(entry instanceof TraceMedia)) return entry;
        locations.push(position);
        if (!frames.has(entry.bytes)) frames.set(entry.bytes, frames.size);
        return [frames.get(entry.bytes), entry.prefix, entry.mime];
      });
      const id = locations.join(',') + ':' + json;
      if (!blocks.has(id)) blocks.set(id, { value });
      return blocks.get(id);
    }
    const json = JSON.stringify(value);
    if (!blocks.has(json)) blocks.set(json, json);
    return blocks.get(json);
  }
  function clean(parent) {
    if (!parent || typeof parent !== 'object') return;
    for (const name of Object.keys(parent)) {
      const value = parent[name];
      if (privateField.test(name) || privatePart(value)) {
        if (Array.isArray(parent)) parent[name] = null;
        else delete parent[name];
      } else if (typeof value === 'string') {
        const text = redact(value, key);
        const attachment = text === value && inlineMedia(name, text, parent, index);
        if (attachment) {
          binary.add(parent);
          binary.add(attachment);
        }
        parent[name] = attachment || text;
      } else if (value && typeof value === 'object') {
        clean(value);
        if (binary.has(value)) binary.add(parent);
      }
    }
  }
  try {
    const parsed = JSON.parse(body);
    if (typeof parsed === 'string') return { raw: redact(parsed, key) };
    if (privatePart(parsed)) return { raw: null };
    clean(parsed);
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') return { raw: parsed };
    for (const name of Object.keys(parsed)) {
      const value = parsed[name];
      if (Array.isArray(value)) {
        parsed[name] = history(value, block, lists.get(name));
        lists.set(name, parsed[name]);
      } else parsed[name] = block(value);
    }
    return { fields: parsed };
  } catch {
    return { raw: { unavailable: 'Non-JSON request' } };
  }
}

function modelTrace({ record, delta, chat, pool }, config, purpose) {
  let request, first;
  return {
    begin(kind) {
      request = undefined;
      purpose = kind;
    },
    fetch(url, init, send = fetch, transport, activeProtocol) {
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
        body: requestBody(init.body, pool, chat, config.apiKey),
      });
      first = true;
      const sentId = request;
      response.then(
        (result) => {
          record('api.headers', {
            request: sentId,
            status: result.status,
            requestId: result.headers.get('x-request-id') ?? result.headers.get('request-id'),
          });
        },
        (error) => {
          record('api.networkError', { request: sentId, error: redact(String(error), config.apiKey) });
        },
      );
      return response;
    },
    part(part) {
      if (!request) return;
      if (first && (part.type.endsWith('-delta') || part.type === 'tool-call')) {
        first = false;
        record('api.firstOutput', { request, kind: part.type });
      }
      if (part.type === 'text-delta') delta('api.text', request, part.text);
      if (part.type === 'tool-input-delta') delta('api.toolDelta', request, part.delta, part.id);
      if (part.type === 'tool-input-start')
        record('api.toolInput', { request, toolCallId: part.id, name: part.toolName });
    },
    videoResponse(data) {
      if (!data) return;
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
          if (!request) return;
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
