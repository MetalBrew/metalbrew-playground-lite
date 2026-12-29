// Ordered delivery keeps the Annex B references intact. Each message is part of
// one access unit. The first starts with its byte length (u32 BE), key flag and height (u16 BE).
export async function cameraVideo(pc, codec) {
  if (codec !== 'avc1.42C028' || !globalThis.VideoDecoder) return;
  if (!(await VideoDecoder.isConfigSupported({ codec })).supported) return;
  const streams = new Map();

  function open(name) {
    const channel = pc.createDataChannel('video:' + name);
    channel.binaryType = 'arraybuffer';
    const listeners = new Set();
    const stream = { listeners, update };
    let target;
    function update() {
      if (!listeners.size) return close();
      if (channel.readyState !== 'open') return;
      const next = Math.max(...Array.from(listeners, (item) => item.height));
      if (next !== target) channel.send(String(next));
      target = next;
    }
    channel.onopen = update;
    streams.set(name, stream);
    let bytes, type, offset, height;
    function close(error) {
      if (streams.get(name) !== stream) return;
      streams.delete(name);
      // Stop encoding without waiting for the SCTP stream reset to finish.
      if (channel.readyState === 'open') channel.send('stop');
      channel.close();
      for (const listener of listeners) listener.error(error);
      listeners.clear();
    }
    channel.onclose = () => close(Error('Camera stream closed: ' + name));
    channel.onmessage = ({ data }) => {
      if (!listeners.size) return;
      let start = 0;
      if (!bytes) {
        const header = new DataView(data);
        const length = data.byteLength >= 7 && header.getUint32(0);
        if (!length || length > 8 * 1024 * 1024) return close(Error('Invalid video frame'));
        height = header.getUint16(5);
        type = header.getUint8(4) ? 'key' : 'delta';
        bytes = new Uint8Array(length);
        start = 7;
        offset = 0;
      }
      const part = new Uint8Array(data, start);
      if (part.length > bytes.length - offset) return close(Error('Invalid video fragment'));
      bytes.set(part, offset);
      offset += part.length;
      if (offset !== bytes.length) return;
      const frame = bytes;
      bytes = null;
      for (const listener of listeners) {
        // A recorder joining a small preview must skip any queued 360p GOP.
        if (height < listener.height) {
          listener.ready = false;
          continue;
        }
        if (!listener.ready && type !== 'key') continue;
        listener.ready = true;
        try {
          listener.output(type, frame);
        } catch (error) {
          listeners.delete(listener);
          listener.error(error);
          update();
        }
      }
    };
    return stream;
  }

  function subscribe(name, height, output, error) {
    const { listeners, update } = streams.get(name) ?? open(name);
    const listener = { height, output, error };
    listeners.add(listener);
    update();
    function unsubscribe() {
      if (listeners.delete(listener)) update();
    }
    unsubscribe.resize = (height) => {
      listener.height = height;
      update();
    };
    return unsubscribe;
  }
  return { codec, subscribe };
}
