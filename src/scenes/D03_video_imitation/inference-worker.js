import * as ort from 'onnxruntime-web/wasm';
import { runInferenceWorker } from './worker-runtime.js';

runInferenceWorker(ort, 'ort', ['wasm']);
