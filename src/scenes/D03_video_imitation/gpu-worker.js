import * as ort from 'onnxruntime-web/webgpu';
import { runInferenceWorker } from './worker-runtime.js';

ort.env.webgpu.powerPreference = 'high-performance';
runInferenceWorker(ort, 'ort-webgpu', ['webgpu', 'wasm']);
