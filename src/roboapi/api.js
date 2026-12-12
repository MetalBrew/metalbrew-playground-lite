import { locale, msg } from '../language.js';
const prefix = '/api/roboapi';
const validTurn = (value) => Number.isSafeInteger(Number(value)) && Number(value) >= 1;
const requestTimeout = 30_000;
const busySession = (error) => error.status === 409 && /request in progress/i.test(error.detail);
const retryable = (error) => error instanceof TypeError || [502, 503, 504].includes(error.status);

function readActionMessage(value) {
  const message = value?.choices?.[0]?.message, tool = message?.tool_calls?.[0];
  if (message?.role !== 'assistant' || message.tool_calls?.length !== 1 || tool?.type !== 'function' || tool.function?.name !== 'execute_actions' || !tool.id) return null;
  return { message, toolId: tool.id, actions: null };
}

export function createRoboAPI(key) {
  async function request(method, path, body, signal) {
    const response = await fetch(`${prefix}${path}`, {
      method, signal, cache: 'no-store', credentials: 'same-origin', redirect: 'error',
      headers: { 'X-Playground-Language': locale, 'X-Playground-RoboAPI': '1', Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const requestId = response.headers.get('X-Request-ID');
    const value = await response.json().catch(() => null);
    if (!response.ok || !value) {
      const detail = String(value?.error?.message ?? value?.error ?? msg.roboapi.invalidResponse).replaceAll(key, '[redacted]').slice(0, 400);
      throw Object.assign(new Error(`${method} ${path} · HTTP ${response.status}${requestId ? ` · ${requestId}` : ''} · ${detail}`), { status: response.status, detail });
    }
    return { value, requestId };
  }
  return {
    async models(signal) {
      const { value } = await request('GET', '/models', null, signal);
      return (value.data ?? []).map((item) => item?.id).filter((id) => typeof id === 'string' && id);
    },
    async schema(model, signal) { return (await request('GET', `/models/${encodeURIComponent(model)}/schema`, null, signal)).value; },
    async open(model) {
      const { value } = await request('POST', '/sessions', { model }, AbortSignal.timeout(requestTimeout));
      if (typeof value.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value.id) || !validTurn(value.next_turn ?? 1)) throw new Error(msg.roboapi.invalidSession);
      return { model, id: value.id, turn: Number(value.next_turn ?? 1) };
    },
    async infer(session, instruction, { state, image }, previous = []) {
      const { value, requestId } = await request('POST', '/chat/completions', {
        model: session.model,
        metadata: { session_id: session.id, turn: String(session.turn) },
        messages: [...previous, { role: 'user', content: [
          { type: 'text', text: JSON.stringify({ instruction, state }) },
          { type: 'image_url', image_url: { url: image } },
        ] }],
      }, AbortSignal.timeout(requestTimeout));
      const meta = value.metadata, block = readActionMessage(value);
      if (!block || meta?.session_id !== session.id || Number(meta.turn) !== session.turn || Number(meta.next_turn) !== session.turn + 1) throw new Error(msg.roboapi.invalidTool(requestId));
      session.turn = Number(meta.next_turn);
      block.requestId = requestId;
      try {
        const actions = JSON.parse(block.message.tool_calls[0].function.arguments).output;
        const shape = typeof meta.action_shape === 'string' ? JSON.parse(meta.action_shape) : meta.action_shape;
        if (!Array.isArray(actions) || actions.length === 0 || actions.length > 240 || (shape && (shape[0] !== actions.length || shape[1] !== 8))) throw new Error(msg.roboapi.chunkSize);
        if (!actions.every((row) => Array.isArray(row) && row.length === 8 && row.every(Number.isFinite) && Math.abs(Math.hypot(...row.slice(3, 7)) - 1) < .05 && row[7] >= -.01 && row[7] <= 1.01)) throw new Error(msg.roboapi.invalidChunk);
        block.actions = actions;
      } catch (error) { block.error = error.message; }
      return block;
    },
    async close(session, messages, pendingTurn) {
      const path = `/sessions/${session.id}`, deadline = performance.now() + 40_000;
      const closed = (value) => value.id === session.id && value.status === 'closed';
      let delay = 250, verifyClose = false;
      while (true) {
        const cleanupSignal = AbortSignal.timeout(Math.max(1, Math.ceil(deadline - performance.now())));
        try {
          if (verifyClose) {
            const status = await request('GET', path, null, cleanupSignal).catch((error) => {
              if (!retryable(error)) throw error;
              return null;
            });
            if (status && closed(status.value)) return;
          }
          if (pendingTurn !== undefined) {
            const turn = await request('GET', `${path}/turns/${pendingTurn}`, null, cleanupSignal).catch((error) => {
              if (error.status !== 404) throw error;
              return null;
            });
            const block = readActionMessage(turn?.value.response);
            if (block) {
              messages = receipt(block, 0, 'interrupted');
              pendingTurn = undefined;
            }
          }
          const { value } = await request('POST', `${path}/close`, { reason: 'stopped', messages }, cleanupSignal);
          if (!closed(value)) throw new Error(msg.roboapi.closeUnconfirmed);
          return;
        } catch (error) {
          if ((!busySession(error) && !retryable(error)) || performance.now() + delay >= deadline) throw error;
          verifyClose ||= !busySession(error);
          await new Promise((resolve) => setTimeout(resolve, delay));
          delay = Math.min(2500, delay * 2);
        }
      }
    },
  };
}

export function receipt(block, executedSteps, status) {
  return [block.message, { role: 'tool', tool_call_id: block.toolId, content: JSON.stringify({ executed_steps: executedSteps, status }) }];
}
