import { gatherICE } from './signal.js';
import { exchange } from '../sim2real/connection.js';
import { pause } from '../ui/pause.js';
import { msg } from '../locales/index.js';

async function offerVideo(peer, cameras) {
  const sources = [...cameras.values()].map((camera) => {
    const { track } = camera;
    if (!track || track.readyState !== 'live') throw Error(msg.robot.offline);
    const transceiver = peer.addTransceiver(track, { direction: 'sendonly' });
    return { camera, transceiver };
  });
  await peer.setLocalDescription(await peer.createOffer());
  await gatherICE(peer);
  return sources.map(({ camera, transceiver }) => {
    const { name, label, note, fov, rotation } = camera;
    return { name, label, note, fov, rotation, mid: transceiver.mid };
  });
}

async function tuneVideo(sender) {
  const parameters = sender.getParameters();
  if (!parameters.encodings?.length) return;
  parameters.degradationPreference = 'maintain-framerate';
  for (const encoding of parameters.encodings) {
    encoding.maxBitrate = 2500000;
    encoding.maxFramerate = 30;
  }
  // Some mobile browsers only implement the capture-side constraints.
  await sender.setParameters(parameters).catch(() => {});
}

export async function publishCameras(cameras, signal, { ready, claim, connected }) {
  const base = new URL('api/sim2real/', new URL(import.meta.env.BASE_URL, location.origin));
  let registration, peer, timer, channel;
  const send = (action, data) =>
    exchange(
      new URL('camera-' + action, base),
      data,
      AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      registration?.device,
    );
  const ended = Promise.withResolvers();
  function notify(message) {
    if (channel?.readyState === 'open') channel.send(JSON.stringify(message));
  }
  function close() {
    clearTimeout(timer);
    notify({ event: 'stopped', error: msg.mobile.ended });
    peer?.close();
    ended.resolve();
    if (registration) {
      fetch(new URL('camera-close', base), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + registration.device },
        body: JSON.stringify({ room: registration.room }),
        keepalive: true,
      }).catch(() => {});
      registration = null;
    }
  }
  signal.addEventListener('abort', close, { once: true });
  try {
    let offer;
    while (!offer) {
      registration = await send('register', {});
      const { room, code, expiry } = registration;
      ready(code);
      do {
        ({ offer } = await send('poll', { room }));
        if (!offer) await pause(800, signal);
      } while (!offer && Date.now() + 5500 < expiry);
    }
    const nodeName = claim();
    peer = new RTCPeerConnection({ iceServers: [] });
    peer.onconnectionstatechange = () => {
      if (['failed', 'closed'].includes(peer.connectionState)) ended.resolve();
    };
    peer.ondatachannel = (event) => {
      channel = event.channel;
      channel.onclose = () => ended.resolve();
      channel.onmessage = async ({ data }) => {
        const { id, op, name, sdp } = JSON.parse(data);
        try {
          if (op === 'hello') {
            const sources = await offerVideo(peer, cameras);
            notify({
              id,
              result: {
                version: 1,
                cameraNode: true,
                nodeName,
                cameras: sources,
                sdp: peer.localDescription.sdp,
              },
            });
          } else if (op === 'answer') {
            await peer.setRemoteDescription({ type: 'answer', sdp });
            clearTimeout(timer);
            for (const sender of peer.getSenders()) void tuneVideo(sender);
            notify({ id, result: true });
            connected(notify, ended.resolve);
          } else if (op === 'disconnect') ended.resolve();
          else if (op === 'remove') {
            cameras.get(name)?.release();
            notify({ id, result: true });
          }
        } catch (e) {
          notify({ id, error: e.message });
          ended.reject(e);
        }
      };
    };
    await peer.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
    await peer.setLocalDescription(await peer.createAnswer());
    await gatherICE(peer);
    timer = setTimeout(() => ended.reject(Error(msg.robot.timeout)), 20000);
    await Promise.all([
      send('answer', { room: registration.room, claim: offer.claim, sdp: peer.localDescription.sdp }),
      ended.promise,
    ]);
  } finally {
    signal.removeEventListener('abort', close);
    close();
  }
}
