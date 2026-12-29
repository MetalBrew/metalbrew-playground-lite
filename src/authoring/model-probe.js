import { streamText, tool } from 'ai';
import { z } from 'zod/mini';
import { probeCompaction } from './model-compaction.js';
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

  const code = crypto.getRandomValues(new Uint32Array(1))[0].toString(16);
  const suffix = crypto.getRandomValues(new Uint16Array(1))[0].toString(16);
  const tools = {
    check_connection: tool({ inputSchema: z.object({ color: z.string() }), execute: ({ color }) => color }),
  };
  const transport = await modelTransport(config, null, null, abortSignal, true);
  let functions = true,
    stream = false;
  const send = (messages) =>
    transport.step(
      messages,
      async (options, input) => {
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
        }
        abortSignal.throwIfAborted();
        const step = (await result.steps)[0];
        if (!step?.text && !step?.toolCalls.length) throw Error('Empty model response');
        return step;
      },
      (step) => step.text.includes(code + '-' + suffix),
      `Follow the connection test. After the tool returns, reply with the code in the first user message followed immediately by -${suffix}.`,
    );
  try {
    const text = `Call check_connection once with the image color in English. The test code is ${code}. After the tool returns, format it as instructed.`;
    const messages = [{ role: 'user', content: [{ type: 'text', text }, image] }];
    const first = await send(messages);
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
      ...(await probeCompaction(config, abortSignal, transport.triggerSocket)),
      model: last.response.modelId || config.model,
      stream,
      tools: !!called && last.finishReason === 'stop' && !!last.text,
      image: new RegExp('\\b' + color + '\\b', 'i').test(called?.output ?? first.text),
      cached: last.usage.inputTokenDetails?.cacheReadTokens,
      ms: Math.round(performance.now() - start),
      request: last.response.headers?.['x-request-id'] ?? last.response.headers?.['request-id'],
    };
  } finally {
    transport.close();
  }
}
