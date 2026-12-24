import { msg } from '../locales/index.js';
import { BufferedReadableStream } from '@yume-chan/stream-extra';

export async function openStream(adb, signal) {
  signal?.throwIfAborted();
  const socket = await adb.createSocket('localabstract:metalbrew-xr');
  const reader = new BufferedReadableStream(socket.readable);
  const close = () => {
    void socket.close().catch(() => {});
    void reader.cancel().catch(() => {});
  };
  signal?.addEventListener('abort', close, { once: true });
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    close();
  }, 5000);
  try {
    signal?.throwIfAborted();
    const header = new TextDecoder().decode(await reader.readExactly(8));
    signal?.throwIfAborted();
    if (header !== 'MBXRCTRL') throw new Error(msg.xr.mismatch);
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
