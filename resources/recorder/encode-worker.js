import { serializeRecording, validateRecording } from '../../src/demos/trajectory.js';
import { recordingSpecs } from './specs.js';

self.onmessage = async ({ data: { recording } }) => {
  try {
    validateRecording(recording, recordingSpecs.get(recording.scene));
    const stream = new Blob([serializeRecording(recording)])
      .stream()
      .pipeThrough(new CompressionStream('gzip'));
    self.postMessage({ type: 'saved', blob: await new Response(stream).blob() });
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message });
  }
};
