import { BufferedReadableStream } from '@yume-chan/stream-extra';

export async function openXRStream(adb, protocol, signal) {
  const deadline = performance.now() + 5000;
  let socket;
  while (!socket) {
    signal?.throwIfAborted();
    try { socket = await adb.createSocket('localabstract:metalbrew-xr'); }
    catch (error) {
      signal?.throwIfAborted();
      if (!/socket open failed/i.test(error.message)) throw new Error(`无法建立 USB 遥操通道：${error.message}`, { cause: error });
      if (performance.now() >= deadline) throw new Error('头显 App 的 USB 服务未就绪。请安装/更新头显 App，并在头显中完全退出后重新启动，再进入遥操。', { cause: error });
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
    if (header !== `MBXR${String(protocol).padStart(4, '0')}`) throw new Error('USB 数据协议不匹配，请更新头显 App。');
    return { socket, reader };
  } catch (error) {
    close();
    signal?.throwIfAborted();
    throw new Error(timedOut ? '头显 App 未完成 USB 握手，请完全退出并重新启动 App 后再连接。' : `无法建立 USB 遥操通道：${error.message}`, { cause: error });
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', close);
  }
}
