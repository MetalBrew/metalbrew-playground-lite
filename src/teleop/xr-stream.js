import { msg } from '../locales/index.js';
import { BufferedReadableStream } from '@yume-chan/stream-extra';

export async function openXRStream(adb, protocol, signal) {
  const deadline = performance.now() + 5000;
  let socket;
  while (!socket) {
    signal?.throwIfAborted();
    try { socket = await adb.createSocket('localabstract:metalbrew-xr'); }
    catch (error) {
      signal?.throwIfAborted();
      if (!/socket open failed/i.test(error.message)) throw new Error(msg.xr.channel(error.message), { cause: error });
      if (performance.now() >= deadline) throw new Error(msg.xr.service, { cause: error });
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  const reader = new BufferedReadableStream(socket.readable);
  const close = () => { void socket.close().catch(() => {}); void reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', close, { once: true });
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; close(); }, 5000);
  try {
    signal?.throwIfAborted();
    const header = new TextDecoder().decode(await reader.readExactly(8));
    signal?.throwIfAborted();
    if (header !== `MBXR${String(protocol).padStart(4, '0')}`) throw new Error(msg.xr.mismatch);
    return { socket, reader };
  } catch (error) {
    close();
    signal?.throwIfAborted();
    throw new Error(timedOut ? msg.xr.handshake : msg.xr.channel(error.message), { cause: error });
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', close);
  }
}
