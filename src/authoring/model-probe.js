import { streamText, tool } from 'ai';
import { z } from 'zod';
import { modelTransport } from './model-transport.js';

export async function probeModel(config, abortSignal) {
  const start = performance.now();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const color = ['red', 'blue', 'green'][Math.floor(Math.random() * 3)];
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 64, 64);
  const image = { type: 'file', mediaType: 'image/png', data: canvas.toDataURL().split(',')[1] };
  // A gateway may accept the previous ID but silently discard it.
  const code = crypto.getRandomValues(new Uint32Array(1))[0].toString(16);
  const tools = {
    check_connection: tool({ inputSchema: z.object({ color: z.string() }), execute: ({ color }) => color }),
  };
  const transport = await modelTransport(config, null, null, abortSignal, true);
  let vision = true,
    functions = true,
    stream = false;
  const send = (messages) =>
    transport.step(
      messages,
      async (options, input, started) => {
        const result = streamText({
          ...options,
          abortSignal,
          maxRetries: 0,
          messages: input,
          tools: functions ? tools : undefined,
          onError() {},
        });
        for await (const part of result.fullStream) {
          if (part.type === 'error') throw part.error;
          if (part.type.endsWith('-delta')) stream = true;
          if (part.type.endsWith('-delta') || part.type === 'tool-call') started();
        }
        abortSignal.throwIfAborted();
        const step = (await result.steps)[0];
        if (!step?.text && !step?.toolCalls.length) throw Error('Empty model response');
        return step;
      },
      (step) => step.text.includes(code),
    );
  try {
    let first, messages;
    for (;;) {
      const value = vision ? 'the image color in English' : 'the word test';
      const text = functions
        ? `Call check_connection once with ${value}. After the tool returns, reply only with the code ${code}.`
        : `Remember the code ${code}. Reply only with ${value}.`;
      messages = [{ role: 'user', content: [{ type: 'text', text }, ...(vision ? [image] : [])] }];
      try {
        first = await send(messages);
        break;
      } catch (error) {
        abortSignal.throwIfAborted();
        if (![400, 415, 422].includes(error.statusCode)) throw error;
        const detail = [error.message, error.responseBody].join(' ');
        if (vision && /image|vision|multimodal/i.test(detail)) vision = false;
        else if (functions && /tool|function.call/i.test(detail)) functions = false;
        else throw error;
      }
    }
    const called = first.toolResults[0];
    messages.push(...first.response.messages);
    transport.commit(messages.filter((m) => m.role !== 'tool'));
    let last = first;
    if (called || ['responses', 'interactions'].includes(transport.status.protocol)) {
      if (!called) {
        messages.push({ role: 'user', content: 'Reply only with the code from the first message.' });
        functions = false;
      }
      last = await send(messages);
    }
    return {
      ...transport.status,
      model: last.response.modelId || config.model,
      stream,
      tools: !!called && last.finishReason === 'stop' && !!last.text,
      image: vision && new RegExp('\\b' + color + '\\b', 'i').test(called?.output ?? first.text),
      cached: last.usage.inputTokenDetails?.cacheReadTokens,
      ms: Math.round(performance.now() - start),
      request: last.response.headers?.['x-request-id'] ?? last.response.headers?.['request-id'],
    };
  } finally {
    transport.close();
  }
}
