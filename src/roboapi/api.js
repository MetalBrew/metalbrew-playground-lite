const prefix = '/api/roboapi';
const validTurn = (value) => Number.isSafeInteger(Number(value)) && Number(value) >= 1;

export function createRoboAPI(key) {
  async function request(method, path, body, signal) {
    const response = await fetch(`${prefix}${path}`, {
      method, signal, cache: 'no-store', credentials: 'same-origin', redirect: 'error',
      headers: { 'X-Playground-RoboAPI': '1', Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const requestId = response.headers.get('X-Request-ID');
    const value = await response.json().catch(() => null);
    if (!response.ok || !value) {
      const message = value?.error?.message ?? value?.error ?? '无效响应';
      throw new Error(`${method} ${path} · HTTP ${response.status}${requestId ? ` · ${requestId}` : ''}：${String(message).replaceAll(key, '[redacted]').slice(0, 400)}`);
    }
    return { value, requestId };
  }
  return {
    async models(signal) {
      const { value } = await request('GET', '/models', null, signal);
      return (value.data ?? []).map((item) => item?.id).filter((id) => typeof id === 'string' && id);
    },
    async schema(model, signal) { return (await request('GET', `/models/${encodeURIComponent(model)}/schema`, null, signal)).value; },
    async open(model, signal) {
      const { value } = await request('POST', '/sessions', { model }, signal);
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(value.id) || !validTurn(value.next_turn ?? 1)) throw new Error('无效的 RoboAPI 会话');
      return { model, id: value.id, turn: Number(value.next_turn ?? 1) };
    },
    async infer(session, instruction, { state, image }, previous = [], signal) {
      const { value, requestId } = await request('POST', '/chat/completions', {
        model: session.model,
        metadata: { session_id: session.id, turn: String(session.turn) },
        messages: [...previous, { role: 'user', content: [
          { type: 'text', text: JSON.stringify({ instruction, state }) },
          { type: 'image_url', image_url: { url: image } },
        ] }],
      }, signal);
      const message = value.choices?.[0]?.message, tool = message?.tool_calls?.[0], meta = value.metadata;
      if (message?.role !== 'assistant' || message.tool_calls?.length !== 1 || tool.type !== 'function' || tool.function?.name !== 'execute_actions' || !tool.id || meta?.session_id !== session.id || Number(meta.turn) !== session.turn || Number(meta.next_turn) !== session.turn + 1) throw new Error(`无效的 RoboAPI 工具或轮次 · ${requestId}`);
      session.turn = Number(meta.next_turn);
      const block = { requestId, message, toolId: tool.id, actions: null };
      try {
        const actions = JSON.parse(tool.function.arguments).output;
        const shape = typeof meta.action_shape === 'string' ? JSON.parse(meta.action_shape) : meta.action_shape;
        if (!Array.isArray(actions) || actions.length === 0 || actions.length > 240 || (shape && (shape[0] !== actions.length || shape[1] !== 8))) throw new Error('动作块尺寸无效');
        if (!actions.every((row) => Array.isArray(row) && row.length === 8 && row.every(Number.isFinite) && Math.abs(Math.hypot(...row.slice(3, 7)) - 1) < .05 && row[7] >= -.01 && row[7] <= 1.01)) throw new Error('动作块含无效位姿或开度');
        block.actions = actions;
      } catch (error) { block.error = error.message; }
      return block;
    },
    async close(session, messages) {
      const { value } = await request('POST', `/sessions/${session.id}/close`, { reason: 'stopped', messages });
      if (value.id !== session.id || value.status !== 'closed') throw new Error('无法确认 RoboAPI 会话已关闭');
    },
  };
}

export function receipt(block, executedSteps, status) {
  return [block.message, { role: 'tool', tool_call_id: block.toolId, content: JSON.stringify({ executed_steps: executedSteps, status }) }];
}
