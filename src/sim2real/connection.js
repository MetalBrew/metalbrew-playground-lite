import { gatherICE } from '../phone-signal.js';

const pause = (ms, signal) => new Promise((resolve, reject) => {
  const cancel = () => { clearTimeout(timer); reject(signal.reason); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', cancel); resolve(); }, ms);
  if (signal.aborted) cancel(); else signal.addEventListener('abort', cancel, { once: true });
});

async function exchange(url, payload, signal, token, local = false) {
  const response = await fetch(url, {
    method: 'POST', cache: 'no-store', signal, credentials: local ? 'omit' : 'same-origin',
    ...(local ? { targetAddressSpace: 'local' } : {}),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(payload),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '无法建立连接');
  return result;
}

function lanEndpoint(text) {
  const endpoint = new URL(/^https?:\/\//i.test(text) ? text : `http://${text}`);
  const host = endpoint.hostname;
  if (endpoint.username || endpoint.password || endpoint.pathname !== '/' || endpoint.search || endpoint.hash ||
      !/^(?:\d{1,3}\.){3}\d{1,3}$|^\[[a-f\d:]+\]$/i.test(host)) throw new Error('请输入机器人 IP 地址');
  if (!endpoint.port) endpoint.port = '5544';
  endpoint.pathname = '/offer';
  return endpoint;
}

async function confirmation(offer, answer) {
  const fingerprints = [offer, answer].map((sdp) => /^a=fingerprint:sha-256 ([0-9A-F:]+)\s*$/im.exec(sdp)?.[1]?.toUpperCase());
  if (fingerprints.some((value) => !value)) throw new Error('协商缺少证书校验信息');
  const raw = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(fingerprints.join('\n'))));
  return Array.from(raw.subarray(0, 3), (value) => value.toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function openRobot({ onState, onClose }) {
  const pc = new RTCPeerConnection({ iceServers: [] });
  const control = pc.createDataChannel('session');
  const state = pc.createDataChannel('state', { ordered: false, maxRetransmits: 0 });
  const camera = pc.createDataChannel('camera');
  const abort = new AbortController();
  const requests = new Map();
  let serial = 0, timer, closed = false, inSync = false;
  camera.binaryType = 'arraybuffer';

  function close(error) {
    if (closed) return;
    closed = true;
    abort.abort(error);
    clearInterval(timer);
    for (const task of requests.values()) task.finish(error || new Error('连接已断开'));
    pc.close();
    if (inSync) onClose(error);
  }
  pc.onconnectionstatechange = () => {
    if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) close(new Error('机器人连接已断开'));
  };
  state.onmessage = ({ data }) => {
    if (inSync && typeof data === 'string' && data.length < 24000) onState(JSON.parse(data));
  };

  function request(op, args = {}, timeout = 5000) {
    if (control.readyState !== 'open') return Promise.reject(new Error('连接已断开'));
    const id = ++serial;
    return new Promise((resolve, reject) => {
      const finish = (error, result) => {
        clearTimeout(expiry);
        requests.delete(id);
        if (error) reject(error); else resolve(result);
      };
      const expiry = setTimeout(() => finish(new Error('机器人未及时响应')), timeout);
      requests.set(id, { finish, camera: op === 'camera' });
      try { control.send(JSON.stringify({ id, op, ...args })); } catch (error) { finish(error); }
    });
  }
  control.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.event === 'stopped') { close(new Error(message.error)); return; }
    requests.get(message.id)?.finish(message.error ? new Error(message.error) : null, message.result);
  };
  camera.onmessage = ({ data }) => {
    if (!(data instanceof ArrayBuffer) || data.byteLength < 16) return;
    const header = new DataView(data), id = header.getUint32(0), sequence = header.getUint32(4),
      offset = header.getUint32(8), length = header.getUint32(12);
    const task = requests.get(id);
    if (!task?.camera || length <= 0 || length > 8 * 1024 * 1024 || offset + data.byteLength - 16 > length) return;
    if (offset === 0) { task.image = new Uint8Array(length); task.offset = 0; task.sequence = sequence; }
    if (!task.image || task.offset !== offset || task.sequence !== sequence || task.image.length !== length) return;
    task.image.set(new Uint8Array(data, 16), offset);
    task.offset += data.byteLength - 16;
    if (task.offset === length) task.finish(null, { sequence, jpeg: task.image });
  };

  async function connect({ ip, code, verify }) {
    try {
      await pc.setLocalDescription(await pc.createOffer());
      await gatherICE(pc);
      abort.signal.throwIfAborted();
      const sdp = pc.localDescription.sdp;
      let answer, proof;
      if (ip) {
        const local = lanEndpoint(ip);
        try {
          ({ sdp: answer } = await exchange(local, { sdp }, AbortSignal.any([abort.signal, AbortSignal.timeout(8000)]), null, true));
        } catch (error) {
          if (error instanceof TypeError) throw new Error('无法访问此 IP，请检查局域网权限或改用配对码');
          throw error;
        }
        proof = await verify(await confirmation(sdp, answer));
      } else {
        const base = new URL('api/sim2real/', new URL(import.meta.env.BASE_URL, location.origin));
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(25000)]);
        const { room, claim, peer } = await exchange(new URL('join', base), { code, sdp }, signal);
        while (!answer) {
          await pause(450, signal);
          ({ sdp: answer } = await exchange(new URL('result', base), { room, claim }, signal, peer));
        }
      }
      await pc.setRemoteDescription({ type: 'answer', sdp: answer });
      const until = performance.now() + 10000;
      while ([control, camera, state].some((ch) => ch.readyState !== 'open') && performance.now() < until) await pause(35, abort.signal);
      const info = await request('hello', { version: 1, verify: proof });
      if (info.version !== 1) throw new Error('网关协议版本不兼容');
      inSync = true;
      timer = setInterval(() => request('ping', {}, 3500).catch(close), 2500);
      return info;
    } catch (error) {
      close();
      throw error;
    }
  }

  return {
    connect, close, request,
    command(value) { if (state.readyState === 'open' && state.bufferedAmount < 4096) state.send(JSON.stringify(value)); },
  };
}
