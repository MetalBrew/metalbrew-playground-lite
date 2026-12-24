export class SizeLimit extends Error {}

export async function readText(message, limit, signal) {
  if (Number(message.headers.get('content-length')) > limit) throw new SizeLimit();
  signal.throwIfAborted();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  if (typeof message.body?.getReader !== 'function') {
    const bytes = await message.arrayBuffer();
    signal.throwIfAborted();
    if (bytes.byteLength > limit) throw new SizeLimit();
    return decoder.decode(bytes);
  }
  const reader = message.body.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener('abort', cancel, { once: true });
  let size = 0,
    text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > limit) throw new SizeLimit();
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    cancel();
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}
