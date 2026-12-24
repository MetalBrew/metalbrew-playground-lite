import { createHandObservations } from './hand-observations.js';
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_module_internal.js?url';
import { Downloads } from '../downloads.js';
import { createPoseEstimator, liftPose } from './inference.js';

const directory = 'scenes/D03_video_imitation/';
const handFiles = ['mediapipe-vision', directory + 'hand_landmarker.task'];
const models = ['yolox-nano.onnx', 'rtmpose-t.onnx', 'motionagformer-s.onnx'].map((name) => directory + name);

export function runInferenceWorker(ort, runtime, executionProviders) {
  const files = [runtime, runtime + '-module', ...models];
  const loaded = new Map();
  const downloads = new Downloads(({ key, loaded: bytes, size }) => {
    loaded.set(key, { bytes, size });
    self.postMessage({
      stage: 'models',
      fraction:
        ([...loaded.values()].reduce((sum, f) => sum + f.bytes / f.size, 0) /
          (files.length + handFiles.length)) *
        0.9,
    });
  });
  let sessions,
    estimate,
    xy,
    hands,
    handDetector,
    frame = 0;
  async function prepare(count, mirrored) {
    const [wasm, module, ...weights] = await downloads.load(files);
    ort.env.wasm.numThreads = self.crossOriginIsolated
      ? Math.max(1, Math.min(4, navigator.hardwareConcurrency || 1))
      : 1;
    const moduleUrl = URL.createObjectURL(new Blob([module], { type: 'text/javascript' }));
    ort.env.wasm.wasmPaths = { mjs: moduleUrl };
    ort.env.wasm.wasmBinary = wasm.buffer;
    try {
      sessions = [];
      for (const weight of weights)
        sessions.push(await ort.InferenceSession.create(weight, { executionProviders }));
      estimate = createPoseEstimator(ort, sessions[0], sessions[1], mirrored);
      xy = new Float32Array(count * 51);
      hands = createHandObservations(count, mirrored);
    } finally {
      ort.env.wasm.wasmBinary = undefined;
      downloads.release(files);
      URL.revokeObjectURL(moduleUrl);
    }
  }

  async function prepareHands(mirrored) {
    let wasmBinaryPath;
    try {
      const [{ createHandLandmarker }, [wasm, weights]] = await Promise.all([
        import('./hand-landmarker.js'),
        downloads.load(handFiles),
      ]);
      wasmBinaryPath = URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' }));
      handDetector = await createHandLandmarker(mirrored, { wasmLoaderPath, wasmBinaryPath }, weights);
    } finally {
      if (wasmBinaryPath) URL.revokeObjectURL(wasmBinaryPath);
      downloads.release(handFiles);
    }
  }

  self.onmessage = async ({ data }) => {
    try {
      if (data.type === 'load') {
        await Promise.all([prepare(data.count, data.mirrored), prepareHands(data.mirrored)]);
        self.postMessage({ result: true });
        return;
      }
      if (data.type === 'frame') {
        try {
          const points = await estimate(data.image);
          xy.set(points, frame * 51);
          const detections = await handDetector.detect(data.image, points);
          hands.add(frame++, detections, points, data.image.width, data.image.height);
        } finally {
          data.image.close();
        }
        self.postMessage({ result: true });
        return;
      }
      if (data.type === 'lift') {
        handDetector.dispose();
        await Promise.all([sessions[0].release(), sessions[1].release()]);
        const xyz = await liftPose(ort, sessions[2], xy, data.aspect, (fraction) =>
          self.postMessage({ stage: 'lift', fraction }),
        );
        const tracked = hands.finish();
        const transfer = [xy.buffer, xyz.buffer];
        if (tracked) transfer.push(tracked.frames.buffer, tracked.projected.buffer);
        self.postMessage(
          { result: { xy, xyz, handFrames: tracked?.frames, handPoints: tracked?.projected } },
          transfer,
        );
      } else throw Error('Unknown inference request: ' + data.type);
    } catch (error) {
      self.postMessage({ error: error.message });
    }
  };
}
