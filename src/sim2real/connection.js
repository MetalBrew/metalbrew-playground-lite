import { locale, msg } from '../locales/index.js';
import { gatherICE } from '../phone/signal.js';

const imageChunk = 16 * 1024 - 16;
const imageIdleMs = 2000;

export async function exchange(url, payload, signal, token, local = false) {
  const response = await fetch(url, {
    method: 'POST',
    cache: 'no-store',
    signal,
    credentials: local ? 'omit' : 'same-origin',
    ...(local ? { targetAddressSpace: 'local' } : {}),
    headers: {
      ...(!local ? { 'X-Playground-Language': locale } : {}),
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || msg.robot.failed);
  return result;
}

function lanEndpoint(text) {
  const endpoint = new URL(/^https?:\/\//i.test(text) ? text : `http://${text}`);
  const host = endpoint.hostname;
  if (
    endpoint.username ||
    endpoint.password ||
    endpoint.pathname !== '/' ||
    endpoint.search ||
    endpoint.hash ||
    !/^(?:\d{1,3}\.){3}\d{1,3}$|^\[[a-f\d:]+\]$/i.test(host)
  )
    throw new Error(msg.robot.enterIp);
  if (!endpoint.port) endpoint.port = '5544';
  endpoint.pathname = '/offer';
  return endpoint;
}

async function confirmation(offer, answer) {
  const fingerprints = [offer, answer].map((sdp) =>
    /^a=fingerprint:sha-256 ([0-9A-F:]+)\s*$/im.exec(sdp)?.[1]?.toUpperCase(),
  );
  if (fingerprints.some((value) => !value)) throw new Error(msg.robot.certificate);
  const raw = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(fingerprints.join('\n'))),
  );
  return Array.from(raw.subarray(0, 3), (value) => value.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

export function openRobot({ onState, onControl, onClose, cameraNode: cameraOnly = false }) {
  const pc = new RTCPeerConnection({ iceServers: [] });
  const control = pc.createDataChannel('session');
  const channels = [control];
  let state,
    cameraNode = false;
  const abort = new AbortController();
  const requests = new Map(),
    previews = new Map();
  let serial = 0,
    sequence = 0,
    closed = false,
    inSync = false;

  let pendingCommand, lastCommand;
  function flushCommand() {
    if (pendingCommand && state.readyState === 'open') state.send(pendingCommand);
    pendingCommand = undefined;
  }

  function close(error) {
    if (closed) return;
    closed = true;
    pendingCommand = undefined;
    abort.abort(error);
    for (const task of requests.values()) task.finish(error || new Error(msg.mobile.ended));
    pc.close();
    if (inSync) onClose(error);
  }
  pc.onconnectionstatechange = () => {
    if (['failed', 'closed'].includes(pc.connectionState)) close(new Error(msg.robot.disconnected));
  };
  function openChannels() {
    if (!cameraNode) {
      state = pc.createDataChannel('state', { ordered: false, maxRetransmits: 0 });
      state.onbufferedamountlow = flushCommand;
      channels.push(state);
      state.onmessage = ({ data }) => {
        if (inSync && typeof data === 'string' && data.length < 24000) onState(JSON.parse(data));
      };
      const camera = pc.createDataChannel('camera', { ordered: false });
      camera.binaryType = 'arraybuffer';
      camera.onmessage = receiveImage;
      channels.push(camera);
    }
    for (const channel of channels) channel.onclose = () => close(new Error(msg.robot.disconnected));
  }

  function sendRequest(op, args = {}) {
    if (op === 'release' || op === 'exit') {
      pendingCommand = undefined;
      if (op === 'release' && !args.rows && lastCommand?.lease === args.lease) args = lastCommand;
      if (args.rows) args.sequence = ++sequence;
      lastCommand = undefined;
    }
    const id = ++serial;
    return new Promise((resolve, reject) => {
      control.send(JSON.stringify({ ...args, id, op }));
      const finish = (error, result) => {
        if (task.timer != null) clearTimeout(task.timer);
        requests.delete(id);
        if (error) reject(error);
        else resolve(result);
      };
      const task = { finish, camera: op === 'camera' };
      requests.set(id, task);
      if (task.camera && args.timeout != null) {
        const wait = Math.min(2147483647, args.timeout * 1000 + imageIdleMs);
        task.timer = setTimeout(() => finish(null, null), wait);
      }
    });
  }

  async function nextImage(name, stream) {
    const capture = (after) => sendRequest('camera', { name, after, timeout: 2, preview: true });
    if (stream.sequence == null || performance.now() > stream.expires) {
      stream.sequence = (await capture())?.sequence;
      if (stream.sequence == null) return null;
    }
    const frame = await capture(stream.sequence);
    stream.expires = performance.now() + imageIdleMs;
    if (!frame || frame.sequence === stream.sequence) return null;
    stream.sequence = frame.sequence;
    return frame;
  }

  async function disconnect() {
    try {
      if (cameraNode && inSync && control.readyState === 'open')
        control.send(JSON.stringify({ id: ++serial, op: 'disconnect' }));
    } finally {
      close();
    }
  }
  control.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.event === 'stopped') {
      close(new Error(message.error));
      return;
    }
    if (
      (cameraNode && ['camera-ended', 'camera-rotation'].includes(message.event)) ||
      message.event === 'standby' ||
      message.event === 'control-error' ||
      message.event === 'command-rejected'
    ) {
      if (!message.lease || message.lease === lastCommand?.lease) pendingCommand = lastCommand = undefined;
      onControl?.(message);
      return;
    }
    requests.get(message.id)?.finish(message.error ? new Error(message.error) : null, message.result);
  };

  function receiveImage({ data }) {
    if (!(data instanceof ArrayBuffer) || data.byteLength < 16) return;
    const header = new DataView(data),
      id = header.getUint32(0),
      sequence = header.getUint32(4),
      offset = header.getUint32(8),
      length = header.getUint32(12);
    const task = requests.get(id);
    if (!task?.camera) return;
    const size = data.byteLength - 16;
    const index = offset / imageChunk;
    if (
      !size ||
      length > 8 * 1024 * 1024 ||
      !Number.isInteger(index) ||
      size !== Math.min(imageChunk, length - offset) ||
      (task.image && (task.image.length !== length || task.sequence !== sequence))
    ) {
      task.finish(new Error(msg.robot.incomplete));
      return;
    }
    if (!task.image) {
      task.image = new Uint8Array(length);
      task.parts = new Uint8Array(Math.ceil(length / imageChunk));
      task.received = 0;
      task.sequence = sequence;
      clearTimeout(task.timer);
      function expire() {
        const remaining = task.deadline - performance.now();
        if (remaining > 0) task.timer = setTimeout(expire, remaining);
        else task.finish(null, null);
      }
      task.timer = setTimeout(expire, imageIdleMs);
    }
    if (task.parts[index]) return;
    task.parts[index] = 1;
    task.deadline = performance.now() + imageIdleMs;
    task.image.set(new Uint8Array(data, 16), offset);
    task.received += size;
    if (task.received === length) task.finish(null, { sequence, jpeg: task.image });
  }

  async function connect({ ip, code, verify, selectPath, preferredAddress, cameras }) {
    let address;
    try {
      await pc.setLocalDescription(await pc.createOffer());
      await gatherICE(pc);
      abort.signal.throwIfAborted();
      const sdp = pc.localDescription.sdp;
      let answer, proof;
      if (ip) {
        const local = lanEndpoint(ip);
        ({ sdp: answer } = await exchange(
          local,
          { sdp },
          AbortSignal.any([abort.signal, AbortSignal.timeout(8000)]),
          null,
          true,
        ));
        proof = await verify(await confirmation(sdp, answer));
      } else {
        const base = new URL('api/sim2real/', new URL(import.meta.env.BASE_URL, location.origin));
        const join = (route, address) =>
          exchange(
            new URL(route, base),
            { code, sdp, address, cameraNode: cameraOnly || (cameras ? 'auto' : false) },
            AbortSignal.any([abort.signal, AbortSignal.timeout(10000)]),
          );
        let result = await join('paths', preferredAddress);
        if (result.paths) {
          abort.signal.throwIfAborted();
          const paths = result.paths.sort((a, b) => Number(b.ethernet) - Number(a.ethernet));
          const selected = await selectPath(paths);
          abort.signal.throwIfAborted();
          result = await join('join', selected);
        }
        cameraNode = !!result.cameraNode;
        address = result.address;
        const { room, claim, peer } = result;
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(25000)]);
        while (!answer)
          ({ sdp: answer } = await exchange(new URL('result', base), { room, claim }, signal, peer));
      }
      abort.signal.throwIfAborted();
      if (cameraNode) ({ onControl, onClose } = cameras);
      openChannels();
      await pc.setRemoteDescription({ type: 'answer', sdp: answer });
      abort.signal.throwIfAborted();
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(10000)]);
      let info;
      try {
        await new Promise((resolve, reject) => {
          signal.onabort = () => {
            const error =
              abort.signal.reason ?? new Error(address ? msg.robot.coreBoard(address) : msg.robot.timeout);
            reject(error);
            close(error);
          };
          const check = () => {
            if (channels.every((channel) => channel.readyState === 'open')) resolve();
          };
          for (const channel of channels) channel.onopen = check;
          check();
        });
        info = await sendRequest('hello', { verify: proof });
        if (cameraNode && info.cameraNode) {
          await pc.setRemoteDescription({ type: 'offer', sdp: info.sdp });
          await pc.setLocalDescription(await pc.createAnswer());
          await gatherICE(pc);
          for (const camera of info.cameras) {
            camera.track = pc.getTransceivers().find((t) => t.mid === camera.mid).receiver.track;
          }
          await sendRequest('answer', { sdp: pc.localDescription.sdp });
        }
      } finally {
        signal.onabort = null;
        for (const channel of channels) channel.onopen = null;
      }
      if (!!info.cameraNode !== cameraNode) throw new Error(msg.robot.protocol);
      if (address && address !== info.link?.address) throw new Error(msg.robot.addressMismatch);
      if (cameraNode) cameras.attach(info);
      inSync = true;
      return info;
    } catch (error) {
      close();
      if (error.name === 'TimeoutError') throw new Error(msg.robot.timeout);
      throw error;
    }
  }

  return {
    connect,
    disconnect,
    close,
    request(op, args) {
      if (op !== 'camera' || !args.preview) return sendRequest(op, args);
      const { name } = args;
      if (!previews.has(name)) previews.set(name, {});
      const stream = previews.get(name);
      stream.pending ??= nextImage(name, stream).finally(() => {
        stream.pending = null;
      });
      return stream.pending;
    },
    command(value) {
      if (state.readyState !== 'open') return close(Error(msg.robot.disconnected));
      lastCommand = value;
      value.sequence = ++sequence;
      pendingCommand = JSON.stringify(value);
      if (!state.bufferedAmount) flushCommand();
    },
  };
}
