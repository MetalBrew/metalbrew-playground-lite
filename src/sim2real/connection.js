import { locale, msg } from '../language.js';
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
    headers: { ...(!local ? { 'X-Playground-Language': locale } : {}), 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(payload),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || msg.robot.failed);
  return result;
}

function lanEndpoint(text) {
  const endpoint = new URL(/^https?:\/\//i.test(text) ? text : `http://${text}`);
  const host = endpoint.hostname;
  if (endpoint.username || endpoint.password || endpoint.pathname !== '/' || endpoint.search || endpoint.hash ||
      !/^(?:\d{1,3}\.){3}\d{1,3}$|^\[[a-f\d:]+\]$/i.test(host)) throw new Error(msg.robot.enterIp);
  if (!endpoint.port) endpoint.port = '5544';
  endpoint.pathname = '/offer';
  return endpoint;
}

async function confirmation(offer, answer) {
  const fingerprints = [offer, answer].map((sdp) => /^a=fingerprint:sha-256 ([0-9A-F:]+)\s*$/im.exec(sdp)?.[1]?.toUpperCase());
  if (fingerprints.some((value) => !value)) throw new Error(msg.robot.certificate);
  const raw = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(fingerprints.join('\n'))));
  return Array.from(raw.subarray(0, 3), (value) => value.toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function openRobot({ onState, onControl, onClose, motion = false }) {
  const pc = new RTCPeerConnection({ iceServers: [] });
  const control = pc.createDataChannel('session');
  const state = pc.createDataChannel(motion ? 'motion' : 'state', { ordered: false, maxRetransmits: 0 });
  const camera = motion ? null : pc.createDataChannel('camera');
  const channels = camera ? [control, camera, state] : [control, state];
  const abort = new AbortController();
  const requests = new Map();
  let serial = 0, timer, closed = false, inSync = false, disconnecting;
  if (camera) camera.binaryType = 'arraybuffer';

  function close(error) {
    if (closed) return;
    closed = true;
    abort.abort(error);
    clearInterval(timer);
    for (const task of requests.values()) task.finish(error || new Error(msg.mobile.ended));
    pc.close();
    if (inSync) onClose(error);
  }
  pc.onconnectionstatechange = () => {
    if (['failed', 'closed'].includes(pc.connectionState)) close(new Error(msg.robot.disconnected));
  };
  if (!motion) state.onmessage = ({ data }) => {
    if (inSync && typeof data === 'string' && data.length < 24000) onState(JSON.parse(data));
  };

  function request(op, args = {}, timeout = op === 'disconnect' ? 190000 : op.startsWith('acquire') || op === 'release' ? 95000 : 5000) {
    if (control.readyState !== 'open') return Promise.reject(new Error(msg.mobile.ended));
    if (disconnecting && op !== 'ping') return Promise.reject(new Error(msg.robot.disconnecting));
    const id = ++serial;
    return new Promise((resolve, reject) => {
      const finish = (error, result) => {
        clearTimeout(expiry);
        requests.delete(id);
        if (error) reject(error); else resolve(result);
      };
      const expiry = setTimeout(() => finish(new Error(msg.robot.noResponse)), timeout);
      requests.set(id, { finish, camera: op === 'camera' });
      try { control.send(JSON.stringify({ id, op, ...args })); } catch (error) { finish(error); }
    });
  }

  function disconnect() {
    if (closed || !inSync) { close(); return Promise.resolve(); }
    return disconnecting ??= request('disconnect').then(() => close()).finally(() => { disconnecting = null; });
  }
  control.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.event === 'stopped') { close(new Error(message.error)); return; }
    if (message.event === 'standby' || message.event === 'control-error' || message.event === 'command-rejected') {
      onControl?.(message);
      return;
    }
    requests.get(message.id)?.finish(message.error ? new Error(message.error) : null, message.result);
  };

  function heartbeat() {
    timer = setTimeout(async () => {
      try {
        await request('ping', {}, 5000);
        if (!closed) heartbeat();
      } catch (error) {
        close(error);
      }
    }, 1000);
  }
  if (camera) camera.onmessage = ({ data }) => {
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

  async function connect({ ip, code, verify, selectPath }) {
    let address;
    try {
      const base = !ip && new URL('api/sim2real/', new URL(import.meta.env.BASE_URL, location.origin));
      if (base) {
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(10000)]);
        const { paths } = await exchange(new URL('paths', base), { code }, signal);
        abort.signal.throwIfAborted();
        paths.sort((a, b) => Number(b.ethernet) - Number(a.ethernet));
        address = paths.length > 1 ? await selectPath(paths) : paths[0]?.address;
        abort.signal.throwIfAborted();
      }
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
          if (error instanceof TypeError) throw new Error(msg.robot.unreachable);
          throw error;
        }
        proof = await verify(await confirmation(sdp, answer));
      } else {
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(25000)]);
        const { room, claim, peer } = await exchange(new URL('join', base), { code, sdp, address }, signal);
        while (!answer) {
          await pause(450, signal);
          ({ sdp: answer } = await exchange(new URL('result', base), { room, claim }, signal, peer));
        }
      }
      await pc.setRemoteDescription({ type: 'answer', sdp: answer });
      const until = performance.now() + 10000;
      while (channels.some((ch) => ch.readyState !== 'open') && performance.now() < until) await pause(35, abort.signal);
      if (channels.some((ch) => ch.readyState !== 'open')) throw new Error(address ? msg.robot.coreBoard(address) : msg.robot.timeout);
      const info = await request('hello', { version: 1, verify: proof, ...(motion ? { mode: 'motion' } : {}) });
      if (info.version !== 1 || (motion && info.mode !== 'motion')) throw new Error(msg.robot.protocol);
      if (address && address !== info.link?.address) throw new Error(msg.robot.addressMismatch);
      inSync = true;
      heartbeat();
      return info;
    } catch (error) {
      close();
      throw error;
    }
  }

  return {
    connect, disconnect, request,
    close(error) { if (!disconnecting) close(error); },
    command(value) {
      if (disconnecting || state.readyState !== 'open' || state.bufferedAmount >= 4096) return false;
      state.send(JSON.stringify(value));
      return true;
    },
  };
}
