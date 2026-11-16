export function openPhoneSignal({ role, room, token, onOpen, onMessage, onError, onClose }) {
  const base = new URL('api/phone/', new URL(import.meta.env.BASE_URL, location.origin));
  const controller = new AbortController();
  let socket, closed = false, complete = false, polling, cleanup;
  let outgoing = Promise.resolve();
  const seen = new Set();
  const signal = {
    completeICE: false,
    send(message) {
      if (closed || complete) return Promise.resolve();
      if (socket) { socket.send(JSON.stringify(message)); return Promise.resolve(); }
      outgoing = outgoing.then(() => exchange('POST', message));
      return outgoing;
    },
    connected() {
      complete = true;
      clearTimeout(polling);
      if (signal.completeICE && role === 'desktop') cleanup = setTimeout(remove, 5000);
    },
    close() {
      if (closed) return;
      closed = true;
      clearTimeout(polling);
      clearTimeout(cleanup);
      controller.abort();
      socket?.close();
      if (signal.completeICE) remove();
    },
  };
  async function exchange(method, message) {
    const response = await fetch(new URL('signal', base), {
      method, cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: message ? JSON.stringify(message) : undefined,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '手机配对服务不可用');
    return result;
  }
  function remove() {
    fetch(new URL('signal', base), { method: 'DELETE', headers: { Authorization: `Bearer ${token}` }, keepalive: true }).catch(() => {});
  }
  async function poll() {
    if (closed || complete) return;
    try {
      const { messages } = await exchange('GET');
      if (closed || complete) return;
      for (const message of messages) {
        const identity = JSON.stringify(message);
        if (!seen.has(identity)) { seen.add(identity); onMessage(message); }
      }
      if (!closed && !complete) polling = setTimeout(poll, 700);
    } catch (error) { if (!closed && !complete) onError(error); }
  }
  async function open() {
    try {
      const response = await fetch(new URL('config', base), { cache: 'no-store', signal: controller.signal });
      if (!response.ok) throw new Error('无法连接手机配对服务，请刷新页面检查访问许可');
      const config = await response.json();
      if (closed) return;
      if (config.transport === 'http') {
        signal.completeICE = true;
        onOpen();
        await outgoing;
        if (closed) return;
        poll();
      } else {
        const endpoint = new URL('signal', base);
        endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
        socket = new WebSocket(endpoint);
        socket.onopen = onOpen;
        socket.onmessage = ({ data }) => {
          try { onMessage(JSON.parse(data)); } catch (error) { onError(error); }
        };
        socket.onerror = () => onError(new Error('无法连接配对服务，请检查服务器地址'));
        socket.onclose = onClose;
      }
    } catch (error) { if (!closed) onError(error); }
  }
  open();
  return signal;
}

export function gatherICE(pc) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('网络候选收集超时，请检查浏览器局域网权限')), 10000);
    function finish(error) {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', change);
      pc.removeEventListener('connectionstatechange', connection);
      if (error) reject(error); else resolve();
    }
    function change() { if (pc.iceGatheringState === 'complete') finish(); }
    function connection() { if (pc.connectionState === 'closed') finish(new Error('配对已取消')); }
    pc.addEventListener('icegatheringstatechange', change);
    pc.addEventListener('connectionstatechange', connection);
    change();
  });
}
