import { Downloads } from '../../runtime.js';
import { createPoseEstimator, liftPose } from './inference.js';

const directory = 'scenes/D03_video_imitation/';
const models = ['yolox-nano.onnx', 'rtmpose-t.onnx', 'motionagformer-s.onnx'].map((name) => directory + name);

export function runInferenceWorker(ort, runtime, executionProviders) {
  const files = [runtime, runtime + '-module', ...models];
  const loaded = new Map();
  const downloads = new Downloads(({ key, loaded: bytes, size }) => {
    loaded.set(key, { bytes, size });
    self.postMessage({ stage: 'models', fraction: [...loaded.values()].reduce((sum, f) => sum + f.bytes / f.size, 0) / files.length * .9 });
  });
  let sessions, estimate, xy, frame = 0;
  async function prepare(count, mirrored) {
    const [wasm, module, ...weights] = await downloads.load(files);
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, navigator.hardwareConcurrency || 1)) : 1;
    const moduleUrl = URL.createObjectURL(new Blob([module], { type: 'text/javascript' }));
    ort.env.wasm.wasmPaths = { mjs: moduleUrl };
    ort.env.wasm.wasmBinary = wasm.buffer;
    try {
      sessions = [];
      for (const weight of weights) sessions.push(await ort.InferenceSession.create(weight, { executionProviders }));
      estimate = createPoseEstimator(ort, sessions[0], sessions[1], mirrored);
      xy = new Float32Array(count * 51);
    } finally {
      ort.env.wasm.wasmBinary = undefined;
      downloads.release(files);
      URL.revokeObjectURL(moduleUrl);
    }
  }

  self.onmessage = async ({ data }) => {
    try {
      if (data.type === 'load') await prepare(data.count, data.mirrored);
      if (data.type === 'frame') {
        try { xy.set(await estimate(data.image), frame++ * 51); }
        finally { data.image.close(); }
      }
      if (data.type === 'lift') {
        const xyz = await liftPose(ort, sessions[2], xy, data.aspect, (fraction) => self.postMessage({ stage: 'lift', fraction }));
        self.postMessage({ result: { xy, xyz } }, [xy.buffer, xyz.buffer]);
      } else self.postMessage({ result: true });
    } catch (error) { self.postMessage({ error: error.message }); }
  };
}
