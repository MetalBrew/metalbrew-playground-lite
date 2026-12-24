import { msg } from '../locales/index.js';
import { gatherICE, openPhoneSignal } from './signal.js';
import { PROTOCOL } from './pose.js';

export function createPeer({ role, room, token, onOpen, onControl, onPose, onStatus, onClose }) {
  if (!globalThis.RTCPeerConnection) throw new Error(msg.mobile.webRtc);
  const pc = new RTCPeerConnection({ iceServers: [] });
  const signal = openPhoneSignal({
    role,
    token,
    onOpen() {
      sendSignal({ type: 'join', role, room, token });
    },
    onMessage: receive,
    onError(error) {
      if (!closed && !opened) fail(error.message || msg.camera.serviceFailed);
    },
    onClose() {
      if (!closed && !opened) fail(msg.runtime.pairingEnded);
    },
  });
  let control,
    pose,
    closed = false,
    opened = false,
    offered = false;
  let incoming = Promise.resolve();
  const candidates = [];
  const sendSignal = (message) =>
    signal.send(message).catch((error) => {
      if (!closed && !opened) fail(error.message);
    });
  let timer;
  function startDeadline() {
    timer ??= setTimeout(() => {
      if (closed || opened) return;
      if (!pc.remoteDescription) fail(msg.runtime.noResponse);
      else fail(msg.runtime.connectionTimeout);
    }, 20000);
  }
  if (role === 'phone') startDeadline();
  function fail(reason) {
    if (closed) return;
    close();
    onClose(reason);
  }
  function checkOpen() {
    if (closed || opened || control?.readyState !== 'open' || pose?.readyState !== 'open') return;
    opened = true;
    clearTimeout(timer);
    signal.connected();
    onOpen();
  }
  function channel(value) {
    if (value.label === 'control') {
      control = value;
      value.onmessage = ({ data }) => {
        if (typeof data !== 'string' || data.length > 4096) return fail(msg.runtime.invalidMessage);
        let message;
        try {
          message = JSON.parse(data);
        } catch {
          return fail(msg.runtime.invalidMessage);
        }
        if (message?.version !== PROTOCOL) return fail(msg.runtime.mismatch);
        onControl(message);
      };
    } else if (value.label === 'pose') {
      pose = value;
      value.binaryType = 'arraybuffer';
      value.onmessage = ({ data }) => onPose?.(data);
    } else {
      value.close();
      return;
    }
    value.onopen = checkOpen;
    value.onclose = () => fail(msg.runtime.disconnected);
    value.onerror = () => fail(msg.runtime.channelError);
    checkOpen();
  }
  if (role === 'desktop') {
    channel(pc.createDataChannel('control', { ordered: true }));
    channel(pc.createDataChannel('pose', { ordered: false, maxRetransmits: 0 }));
  } else pc.ondatachannel = ({ channel: value }) => channel(value);
  pc.onicecandidate = ({ candidate }) => {
    if (candidate && !signal.completeICE) sendSignal({ type: 'signal', candidate: candidate.toJSON() });
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') fail(msg.runtime.failed);
    else if (pc.connectionState === 'disconnected') onStatus(msg.runtime.interrupted);
  };
  async function sendDescription(description) {
    await pc.setLocalDescription(description);
    if (signal.completeICE) await gatherICE(pc);
    if (!closed) await sendSignal({ type: 'signal', description: pc.localDescription.toJSON() });
  }
  async function offer() {
    if (role !== 'desktop' || offered || closed) return;
    offered = true;
    startDeadline();
    onStatus(msg.runtime.connecting);
    await sendDescription(await pc.createOffer());
  }
  function receive(message) {
    incoming = incoming
      .then(async () => {
        if (closed) return;
        if (message.type === 'error') {
          fail(message.reason);
          return;
        }
        if (message.type === 'ended') {
          if (!opened) fail(message.reason);
          return;
        }
        if ((message.type === 'joined' && message.peer) || message.type === 'peer-joined') {
          await offer();
          return;
        }
        if (message.type !== 'signal') return;
        if (message.description) {
          await pc.setRemoteDescription(message.description);
          for (const candidate of candidates.splice(0)) await pc.addIceCandidate(candidate);
          if (message.description.type === 'offer') await sendDescription(await pc.createAnswer());
        } else if (message.candidate) {
          if (pc.remoteDescription) await pc.addIceCandidate(message.candidate);
          else if (candidates.length < 64) candidates.push(message.candidate);
        }
      })
      .catch((error) => fail(msg.runtime.pairingFailed(error.message || error.name || msg.runtime.unknown)));
  }
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    control?.close();
    pose?.close();
    pc.close();
    signal.close();
  }
  return {
    send(message) {
      if (control?.readyState === 'open' && control.bufferedAmount < 16384) {
        control.send(JSON.stringify({ ...message, version: PROTOCOL }));
        return true;
      }
      return false;
    },
    pose(buffer) {
      if (pose?.readyState === 'open' && pose.bufferedAmount === 0) pose.send(buffer);
    },
    get connected() {
      return !closed && opened && pc.connectionState === 'connected';
    },
    close,
  };
}
