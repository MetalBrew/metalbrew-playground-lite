import { languageModel } from './language-model.js';
import { protocol } from './reasoning.js';
import { endpoint } from './endpoint.js';

const events = new EventTarget();
const latest = new Map();
const deployment = (c) => [c.baseUrl, c.model, c.protocol || '', protocol(c), !!c.storeResponses].join('|');

export function transportStatus(config) {
  return latest.get(deployment(config));
}
export function activeProtocol(config) {
  const recent = transportStatus(config);
  return recent?.retryAfter > Date.now() ? recent.protocol : protocol(config);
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
  // Browser-compatible gateways can accept the key as an Upgrade subprotocol.
  // Some negotiate "realtime" even on the Responses path.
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

// Feed the existing Responses decoder, including streamed tool arguments.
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
              return end(Error([detail.code, detail.message].filter(Boolean).join(' ') || 'Responses error'));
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

// Only negotiate equivalent endpoints at the configured provider. An explicit protocol is pinned.
function alternative(kind, error, detail) {
  const unsupported =
    [404, 405, 501].includes(error.statusCode) ||
    (/endpoint|route|responses api|interactions api|\/responses|\/interactions/i.test(detail) &&
      /unsupported|unknown|unrecognized|not supported|not implemented|not found/i.test(detail));
  if (!unsupported || /model[_ ]not[_ ]found/i.test(detail)) return;
  if (kind === 'responses') return 'chat';
  if (kind === 'interactions') return 'google';
}

export async function modelTransport(config, trace, debug, signal, probe = false) {
  signal.throwIfAborted();
  const key = deployment(config);
  const recent = latest.get(key);
  const reuse = !probe && recent?.retryAfter > Date.now();
  let kind = reuse ? recent.protocol : protocol(config);
  const reasons = new Set(reuse ? recent.reasons : []);
  let socket, mode, previous, anchor, status;
  const record = (data) => debug?.record('api.transport', data);
  function fallback(reason) {
    reasons.add(reason);
    record({ protocol: kind, reason });
  }
  function close() {
    socket?.close();
    socket = undefined;
  }
  let adapter = await languageModel({ ...config, protocol: kind }, send);
  signal.throwIfAborted();
  if (kind === 'responses' && !reasons.has('socket')) {
    try {
      socket = await connect(config, signal);
      if (!socket) fallback('socket');
    } catch {
      signal.throwIfAborted();
      fallback('socket');
    }
  }
  function send(url, init) {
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
    const store = !socket && config.storeResponses === true && !reasons.has('continuation');
    const id = incremental ? previous : undefined;
    if (kind === 'responses') return withOptions('openai', { store, previousResponseId: id });
    if (kind === 'interactions') return withOptions('google', { store, previousInteractionId: id });
    if (kind === 'anthropic' && !reasons.has('cache'))
      return withOptions('anthropic', { cacheControl: { type: 'ephemeral' } });
    return adapter;
  }
  return {
    close,
    get adapter() {
      return adapter;
    },
    get status() {
      return status;
    },
    async step(messages, invoke, verify) {
      const offset = anchor && anchor.every((message, i) => message === messages[i]) ? anchor.length : 0;
      if (!offset) previous = undefined;
      for (;;) {
        signal.throwIfAborted();
        if (socket && socket.readyState !== 1) {
          close();
          fallback('socket');
        }
        const incremental = !!previous && !reasons.has('continuation');
        mode = socket ? 'responses-ws' : incremental ? kind + '-http' : 'http-sse';
        const attempt = { protocol: kind, mode, incremental };
        record({ ...attempt, reasons: [...reasons] });
        let output = false;
        try {
          const step = await invoke(
            options(incremental),
            incremental ? messages.slice(offset) : messages,
            () => {
              output = true;
            },
          );
          previous =
            kind === 'responses'
              ? step.providerMetadata?.openai?.responseId
              : kind === 'interactions' && config.storeResponses
                ? step.providerMetadata?.google?.interactionId
                : undefined;
          const continuation = incremental ? verify?.(step) : undefined;
          if (continuation === false) fallback('continuation');
          const retryAfter = reuse ? recent.retryAfter : reasons.size ? Date.now() + 300000 : 0;
          status = { ...attempt, continuation, reasons: [...reasons], retryAfter };
          latest.set(key, status);
          events.dispatchEvent(new Event('change'));
          return step;
        } catch (error) {
          if (output || signal.aborted || [401, 403, 429].includes(error.statusCode)) throw error;
          const detail = [error.message, error.responseBody].join(' ');
          const lost =
            incremental &&
            /previous[_ ](response|interaction)|(?:response|interaction)[_ ]not[_ ]found|no tool call found/i.test(
              detail,
            );
          if (socket && (lost || /WebSocket|unsupported.*response.create|upgrade required/i.test(detail))) {
            close();
            fallback('socket');
          } else if (
            lost ||
            (config.storeResponses &&
              !socket &&
              !reasons.has('continuation') &&
              /\bstore\b.{0,50}(?:unsupported|false|not supported)/i.test(detail))
          ) {
            previous = undefined;
            fallback('continuation');
          } else if (kind === 'anthropic' && !reasons.has('cache') && /cache_control/i.test(detail)) {
            fallback('cache');
          } else {
            const next = !config.protocol && alternative(kind, error, detail);
            if (!next) throw error;
            close();
            fallback(kind);
            kind = next;
            previous = undefined;
            adapter = await languageModel({ ...config, protocol: kind }, send);
          }
        } finally {
          mode = undefined;
        }
      }
    },
    commit(prefix) {
      anchor = prefix;
    },
  };
}
