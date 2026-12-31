import { liveBase } from '../../authoring/api-config.js';
import { randomUUID } from '../../authoring/uuid.js';

export function sessionConfig({ model }, role, history) {
  return {
    model,
    audio: { output: { voice: role.voice || 'bailin' } },
    speech_eagerness: 'medium',
    delegation: { type: 'client', acknowledgement_delay_ms: 800 },
    instructions: [
      role.persona,
      'Converse naturally in the visitor’s language. Keep replies short. Respond to the camera directly.',
      'Backchannel policy: Keep listening sounds brief and occasional.',
      'Interruption policy: Yield promptly when interrupted.',
      'Delegation policy:',
      'Delegate to the backend before any requested gesture, scene change, lookup, calculation or transaction. Wait for verified results before claiming success. Never invent a tool result.',
      ...(Object.keys(role.actions).length
        ? [
            'You have a physical body. Actively delegate to the backend for expressive gestures as you begin most substantive replies, even in casual conversation. Use the visitor’s tone, your vocal delivery and visible reactions to choose the moment.',
            'Especially delegate for greetings, shifts of feeling, explanations and invitations. Speak naturally throughout a gesture handoff. Never announce, narrate or read out gestures or wait for them.',
            'Combine scene work and expression in one delegation per turn. Skip tiny backchannels and avoid repeating a handoff for the same intent.',
            'Available movements: ' + Object.keys(role.actions).join(', '),
          ]
        : []),
      'Scene tools: ' +
        Object.entries(role.tools)
          .map(([name, tool]) => name + ': ' + tool.description)
          .join('; '),
      'Initial scene facts: ' + JSON.stringify(role.state),
    ].join('\n'),
    input: history.slice(-10).map(({ role, text }) => ({
      type: 'message',
      role,
      content: [{ type: role === 'user' ? 'input_text' : 'output_text', text: text.slice(-400) }],
    })),
  };
}

export function liveSession({ config, role, history, audio, video, update, receive, error }) {
  const pc = new RTCPeerConnection();
  const events = pc.createDataChannel('oai-events');
  const controller = new AbortController();
  const { signal } = controller;
  const sender = pc.addTransceiver('video', { direction: 'sendonly' }).sender;
  const tracks = new Set();
  let started = false,
    closed = false,
    timer,
    cameraBusy = false;
  function send(type, payload = {}) {
    if (closed || events.readyState !== 'open') return false;
    events.send(JSON.stringify({ type, event_id: randomUUID(), ...payload }));
    return true;
  }
  function close() {
    if (closed) return;
    send('session.close');
    closed = true;
    clearTimeout(timer);
    controller.abort();
    for (const track of tracks) track.stop();
    audio.srcObject = video.srcObject = null;
    video.hidden = true;
    if (started) setTimeout(() => pc.close(), 1000);
    else pc.close();
  }
  function fail(reason) {
    if (closed) return;
    close();
    error(reason);
  }
  async function acquire(options) {
    const stream = await navigator.mediaDevices.getUserMedia(options);
    const [track] = stream.getTracks();
    if (closed) track.stop();
    signal.throwIfAborted();
    tracks.add(track);
    return track;
  }
  async function camera() {
    if (!started || closed || cameraBusy) return;
    cameraBusy = true;
    let next;
    try {
      const old = sender.track;
      next = old ? null : await acquire({ video: { width: { ideal: 640 }, height: { ideal: 480 } } });
      await sender.replaceTrack(next);
      signal.throwIfAborted();
      old?.stop();
      tracks.delete(old);
      video.srcObject = next ? new MediaStream([next]) : null;
      video.hidden = !next;
      if (next)
        next.onended = () => {
          if (sender.track === next) void camera();
        };
      send('session.instructions.append', {
        delegation_id: null,
        content: next
          ? 'Camera sharing started. Use current frames.'
          : 'Camera off. Do not rely on earlier frames as current.',
      });
    } catch (e) {
      next?.stop();
      if (!closed) throw e;
    } finally {
      cameraBusy = false;
      if (!closed) update('connected', !!sender.track);
    }
  }
  pc.ontrack = ({ track }) => {
    if (closed || track.kind !== 'audio') return;
    audio.srcObject = new MediaStream([track]);
    audio.play().catch(fail);
  };
  pc.onconnectionstatechange = () => {
    if (['failed', 'closed'].includes(pc.connectionState)) fail(Error('WebRTC · ' + pc.connectionState));
  };
  events.onclose = () => fail(Error('Live · disconnected'));
  events.onmessage = ({ data }) => {
    const event = JSON.parse(data);
    if (event.type === 'session.closed') {
      pc.close();
      return fail(Error(event.reason || 'Live · closed'));
    }
    if (closed) return;
    if (event.type === 'error') return fail(Error(event.error?.message || 'Live error'));
    if (event.type === 'session.started') {
      started = true;
      clearTimeout(timer);
      update('connected', false);
    } else receive(event);
  };
  async function connect() {
    update('connecting', false);
    const mic = await acquire({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    mic.onended = () => fail(Error('Microphone disconnected'));
    pc.addTrack(mic);
    timer = setTimeout(() => fail(Error('Live · WebRTC timeout')), 25000);
    await pc.setLocalDescription(await pc.createOffer());
    if (pc.iceGatheringState !== 'complete')
      await new Promise((resolve, reject) => {
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === 'complete') resolve();
        };
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    signal.throwIfAborted();
    const response = await fetch(liveBase + '/live/sessions', {
      method: 'POST',
      signal,
      credentials: 'omit',
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + config.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session: sessionConfig(config, role, history),
        transport: { type: 'webrtc', sdp: pc.localDescription.sdp },
      }),
    });
    if (!response.ok)
      throw Error(
        'Live · HTTP ' +
          response.status +
          ' · ' +
          ((await response.json().catch(() => null))?.error?.code || response.statusText),
      );
    const { transport } = await response.json();
    signal.throwIfAborted();
    await pc.setRemoteDescription({ type: 'answer', sdp: transport.sdp });
  }
  connect().catch(fail);
  return {
    close,
    camera,
    type(text) {
      return (
        started &&
        send('session.thinking.append', {
          delegation_id: null,
          content:
            'The caller typed ' + JSON.stringify(text) + '. Respond aloud and follow the delegation policy.',
        })
      );
    },
    append(content, id = null, speak = false) {
      if (started)
        send(speak ? 'session.commentary.append' : 'session.thinking.append', {
          delegation_id: id,
          content: content.slice(0, 350),
        });
    },
  };
}
