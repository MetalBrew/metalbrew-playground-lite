import { locale, msg } from '../locales/index.js';
import { gatherICE } from '../phone/signal.js';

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
  const version = motion ? 1 : 3;
  const camera = motion ? null : pc.createDataChannel('camera');
  const channels = camera ? [control, camera, state] : [control, state];
  const abort = new AbortController();
  const requests = new Map();
  let serial = 0, closed = false, inSync = false;
  if (camera) camera.binaryType = 'arraybuffer';

  function close(error) {
    if (closed) return;
    closed = true;
    abort.abort(error);
    for (const task of requests.values()) task.finish(error || new Error(msg.mobile.ended));
    pc.close();
    if (inSync) onClose(error);
  }
  pc.onconnectionstatechange = () => {
    if (['failed', 'closed'].includes(pc.connectionState)) close(new Error(msg.robot.disconnected));
  };
  for (const channel of channels) channel.onclose = () => close(new Error(msg.robot.disconnected));
  if (!motion) state.onmessage = ({ data }) => {
    if (inSync && typeof data === 'string' && data.length < 24000) onState(JSON.parse(data));
  };

  let capture = Promise.resolve();
  function request(op, args) {
    if (op !== 'camera') return send(op, args);
    const frame = capture.then(() => send(op, args));
    capture = frame.catch(() => {});
    return frame;
  }

  function send(op, args = {}) {
    const id = ++serial;
    return new Promise((resolve, reject) => {
      control.send(JSON.stringify({ ...args, id, op }));
      const finish = (error, result) => {
        requests.delete(id);
        if (error) reject(error); else resolve(result);
      };
      requests.set(id, { finish, camera: op === 'camera' });
    });
  }

  async function disconnect() {
    try {
      if (motion && inSync && control.readyState === 'open') control.send(JSON.stringify({ id: ++serial, op: 'disconnect' }));
    } finally { close(); }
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

  if (camera) camera.onmessage = ({ data }) => {
    if (!(data instanceof ArrayBuffer) || data.byteLength < 16) return;
    const header = new DataView(data), id = header.getUint32(0), sequence = header.getUint32(4),
      offset = header.getUint32(8), length = header.getUint32(12);
    const task = requests.get(id);
    if (!task?.camera) return;
    if (data.byteLength === 16 || length > 8 * 1024 * 1024 || offset + data.byteLength - 16 > length ||
        offset !== (task.received ?? 0) || (offset && (task.image.length !== length || task.sequence !== sequence))) {
      task.finish(new Error(msg.robot.incomplete));
      return;
    }
    if (!offset) { task.image = new Uint8Array(length); task.sequence = sequence; }
    task.image.set(new Uint8Array(data, 16), offset);
    task.received = offset + data.byteLength - 16;
    if (task.received === length) task.finish(null, { sequence, jpeg: task.image });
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
          ({ sdp: answer } = await exchange(new URL('result', base), { room, claim }, signal, peer));
          if (!answer) await pause(450, signal);
        }
      }
      await pc.setRemoteDescription({ type: 'answer', sdp: answer });
      abort.signal.throwIfAborted();
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(10000)]);
      let info;
      try {
        await new Promise((resolve, reject) => {
          signal.onabort = () => {
            const error = abort.signal.reason ?? new Error(address ? msg.robot.coreBoard(address) : msg.robot.timeout);
            reject(error);
            close(error);
          };
          const check = () => {
            if (channels.every((channel) => channel.readyState === 'open')) resolve();
          };
          for (const channel of channels) channel.onopen = check;
          check();
        });
        info = await request('hello', { version, verify: proof, ...(motion ? { mode: 'motion' } : {}) });
      } finally {
        signal.onabort = null;
        for (const channel of channels) channel.onopen = null;
      }
      if (info.version !== version || (motion && info.mode !== 'motion')) throw new Error(msg.robot.protocol);
      if (address && address !== info.link?.address) throw new Error(msg.robot.addressMismatch);
      inSync = true;
      return info;
    } catch (error) {
      close();
      if (error.name === 'TimeoutError') throw new Error(msg.robot.timeout);
      throw error;
    }
  }

  return {
    connect, disconnect, request, close,
    command(value) {
      if (state.readyState !== 'open') return false;
      state.send(JSON.stringify(value));
      return true;
    },
  };
}
