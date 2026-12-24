import { validateRecording } from './trajectory.js';

self.onmessage = async ({ data: { bytes, model } }) => {
  try {
    const total = bytes.byteLength;
    const progress = (done) => self.postMessage({ type: 'progress', loaded: done ? total : 0, total, done });
    progress(false);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const recording = validateRecording(await new Response(stream).json(), { models: [model] });
    const first = recording.frames[0];
    const stride =
      first.poses.length +
      first.qpos.length +
      first.skins.reduce((sum, skin) => sum + skin.length, 0) +
      (first.field?.values.length || 0);
    const values = new Float32Array(stride * recording.frames.length);
    let offset = 0;
    const pack = (source) => {
      const target = values.subarray(offset, offset + source.length);
      target.set(source);
      offset += source.length;
      return target;
    };
    for (const frame of recording.frames) {
      frame.poses = pack(frame.poses);
      frame.qpos = pack(frame.qpos);
      frame.skins = frame.skins.map(pack);
      if (frame.field) frame.field.values = pack(frame.field.values);
    }
    progress(true);
    self.postMessage({ type: 'loaded', recording }, [values.buffer]);
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message });
  }
};
