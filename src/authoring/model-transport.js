import { languageModel } from './language-model.js';
import { nativeInput, prependWindow } from './model-compaction.js';
import { protocol } from './reasoning.js';
import { endpoint } from './endpoint.js';

const events = new EventTarget();
const latest = new Map();
const deployment = (c) => [c.baseUrl, c.model, c.protocol || '', protocol(c), !!c.storeResponses].join('|');

export function transportStatus(config) {
  return latest.get(deployment(config));
}
export function observeTransport(update) {
  events.addEventListener('change', update);
  return () => events.removeEventListener('change', update);
}

function connect(config, signal) {
  if (!globalThis.location || !globalThis.WebSocket) return;
  const url = new URL(endpoint(config, 'responses'));
  if (url.protocol === 'https:') url.protocol = 'wss:';
  else if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) url.protocol = 'ws:';
  else return;

  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url.href, [
      'responses',
      'realtime',
      'openai-insecure-api-key.' + config.apiKey,
    ]);
    const fail = () => {
      cleanup();
      socket.close();
      reject(Error('Responses WebSocket unavailable'));
    };
    const timer = setTimeout(fail, 5500);
    function cleanup() {
      clearTimeout(timer);
      signal.removeEventListener('abort', fail);
      socket.onopen = socket.onerror = socket.onclose = null;
    }
    signal.addEventListener('abort', fail, { once: true });
    socket.onerror = socket.onclose = fail;
    socket.onopen = () => {
      cleanup();
      resolve(socket);
    };
  });
}

function socketRequest(socket, { body, signal }) {
  const { stream, ...request } = JSON.parse(body);
  const encoder = new TextEncoder();
  return new Promise((resolve, reject) => {
    const close = () => socket.close();
    let started = false;
    const response = new ReadableStream({
      start(controller) {
        function end(error) {
          signal.removeEventListener('abort', close);
          socket.onmessage = socket.onclose = null;
          if (error) {
            controller.error(error);
            reject(error);
            close();
          } else controller.close();
        }
        signal.addEventListener('abort', close, { once: true });
        socket.onclose = () => end(Error('Responses WebSocket interrupted'));
        socket.onmessage = ({ data }) => {
          try {
            const event = JSON.parse(data);
            if (event.type === 'error' || event.type === 'response.failed') {
              const detail = event.error ?? event.response?.error ?? event;
              const error = Error(
                [detail.code, detail.message].filter(Boolean).join(' ') || 'Responses error',
              );
              if (detail.code === 'context_length_exceeded') error.statusCode = 400;
              return end(error);
            }
            if (!event.type?.startsWith('response.')) return end(Error('Unexpected WebSocket event'));
            if (!started) {
              started = true;
              resolve(new Response(response, { headers: { 'content-type': 'text/event-stream' } }));
            }
            controller.enqueue(encoder.encode('data: ' + JSON.stringify(event) + '\n\n'));
            if (['response.completed', 'response.incomplete'].includes(event.type)) end();
          } catch (error) {
            end(error);
          }
        };
      },
      cancel: close,
    });
    signal.throwIfAborted();
    socket.send(JSON.stringify({ type: 'response.create', ...request }));
  });
}

export async function modelTransport(config, trace, debug, signal, probe = false) {
  signal.throwIfAborted();
  const key = deployment(config);
  const kind = protocol(config);
  const reasons = probe ? [] : (latest.get(key)?.reasons.slice() ?? []);
  let socket, mode, previous, previousInstructions, anchor, status, prefix;
  function close() {
    socket?.close();
    socket = undefined;
    previous = undefined;
  }
  const adapter = await languageModel(config, send);
  signal.throwIfAborted();
  if (kind === 'responses' && !reasons.includes('socket')) {
    try {
      socket = await connect(config, signal);
    } catch {
      signal.throwIfAborted();
    }
    if (!socket) reasons.push('socket');
  }
  function send(url, init) {
    init = prependWindow(init, prefix);
    const request = mode && socket ? (_, options) => socketRequest(socket, options) : fetch;
    return trace ? trace.fetch(url, init, request, mode, kind) : request(url, init);
  }
  function options(incremental) {
    function withOptions(provider, values) {
      return {
        ...adapter,
        providerOptions: { [provider]: { ...adapter.providerOptions?.[provider], ...values } },
      };
    }
    const store = !socket && config.storeResponses === true && !reasons.includes('continuation');
    const id = incremental ? previous : undefined;
    if (kind === 'responses') return withOptions('openai', { store, previousResponseId: id });
    if (kind === 'interactions') return withOptions('google', { store, previousInteractionId: id });
    if (kind === 'anthropic') return withOptions('anthropic', { cacheControl: { type: 'ephemeral' } });
    return adapter;
  }
  return {
    close,
    get triggerSocket() {
      // Compaction supplies a complete earlier prefix and never advances the chat anchor.
      if (socket?.readyState === 1) return (_, init) => socketRequest(socket, init);
    },
    get canContinue() {
      return !!previous && !!anchor?.length;
    },
    get status() {
      return status;
    },
    async step(messages, invoke, verify, instructions) {
      signal.throwIfAborted();
      if (socket && socket.readyState !== 1) {
        close();
        reasons.push('socket');
      }
      const responses = kind === 'responses';
      const incremental =
        !!previous &&
        !!anchor?.length &&
        (!responses || instructions === previousInstructions) &&
        anchor.every((message, i) => message === messages[i]);
      mode = socket ? 'responses-ws' : incremental ? kind + '-http' : 'http-sse';
      const attempt = { protocol: kind, mode, incremental, reasons };
      debug?.record('api.transport', attempt);
      try {
        const input = nativeInput(
          incremental ? messages.slice(anchor.length) : messages,
          responses && !incremental ? instructions : undefined,
        );
        prefix = input.prefix;
        const params = options(incremental);
        const step = await invoke(responses ? params : { ...params, instructions }, input.messages);
        previousInstructions = instructions;
        const continuation = incremental ? verify?.(step) : undefined;
        if (continuation === false) reasons.push('continuation');
        previous = undefined;
        if (!reasons.includes('continuation')) {
          if (kind === 'responses' && (socket || config.storeResponses === true))
            previous = step.providerMetadata?.openai?.responseId;
          if (kind === 'interactions' && config.storeResponses)
            previous = step.providerMetadata?.google?.interactionId;
        }
        status = { ...attempt, continuation };
        latest.set(key, status);
        events.dispatchEvent(new Event('change'));
        return step;
      } finally {
        prefix = mode = undefined;
      }
    },
    commit(prefix) {
      anchor = prefix;
    },
  };
}
