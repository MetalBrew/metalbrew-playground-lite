import * as ort from 'onnxruntime-web/wasm';
import { Downloads } from '../scenes/downloads.js';

let encoder, decoder, previous;
async function init() {
  const files = [
    'ort',
    'ort-module',
    'vision/slimsam/vision_encoder.onnx',
    'vision/slimsam/prompt_encoder_mask_decoder.onnx',
  ];
  const [wasm, module, ...weights] = await new Downloads(() => {}).load(files);
  const url = URL.createObjectURL(new Blob([module], { type: 'text/javascript' }));
  ort.env.wasm.numThreads = self.crossOriginIsolated
    ? Math.max(1, Math.min(4, navigator.hardwareConcurrency || 1))
    : 1;
  ort.env.wasm.wasmPaths = { mjs: url };
  ort.env.wasm.wasmBinary = wasm.buffer;
  try {
    encoder = await ort.InferenceSession.create(weights[0]);
    decoder = await ort.InferenceSession.create(weights[1]);
  } catch (error) {
    await encoder?.release();
    throw error;
  } finally {
    ort.env.wasm.wasmBinary = undefined;
    URL.revokeObjectURL(url);
  }
}

function pixels(rgb, width, height, w, h) {
  const image = new ImageData(width, height);
  for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
    image.data[j] = rgb[i];
    image.data[j + 1] = rgb[i + 1];
    image.data[j + 2] = rgb[i + 2];
    image.data[j + 3] = 255;
  }
  const source = new OffscreenCanvas(width, height);
  source.getContext('2d').putImageData(image, 0, 0);
  const ctx = new OffscreenCanvas(w, h).getContext('2d');
  ctx.drawImage(source, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const size = 1024 * 1024,
    values = new Float32Array(3 * size);
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += 4) {
      const p = y * 1024 + x;
      values[p] = (data[i] / 255 - 0.485) / 0.229;
      values[p + size] = (data[i + 1] / 255 - 0.456) / 0.224;
      values[p + 2 * size] = (data[i + 2] / 255 - 0.406) / 0.225;
    }
  return new ort.Tensor('float32', values, [1, 3, 1024, 1024]);
}

function sameImage(rgb, width) {
  if (previous?.width !== width || previous.rgb.length !== rgb.length) return false;
  const other = previous.rgb;
  for (let i = 0; i < rgb.length; i++) if (rgb[i] !== other[i]) return false;
  return true;
}

export async function segment(rgb, width, height, params) {
  if (
    !(rgb instanceof Uint8Array) ||
    rgb.length !== width * height * 3 ||
    !params.length ||
    params.length % 3
  )
    throw Error('Invalid image or prompt');
  const scale = 1024 / Math.max(width, height),
    w = Math.round(width * scale),
    h = Math.round(height * scale);
  const points = [],
    labels = [];
  for (let i = 0; i < params.length; i += 3) {
    const x = params[i],
      y = params[i + 1],
      label = params[i + 2];
    if (x < 0 || y < 0 || x >= width || y >= height || ![0, 1, 2, 3].includes(label))
      throw Error('Invalid prompt pixel');
    points.push((x * w) / width, (y * h) / height);
    labels.push(BigInt(label));
  }
  if (!labels.includes(2n)) {
    points.push(0, 0);
    labels.push(-1n);
  }
  if (!decoder) await init();
  if (!sameImage(rgb, width)) {
    if (previous) for (const tensor of Object.values(previous.embeddings)) tensor.dispose();
    previous = null;
    const embeddings = await encoder.run({ pixel_values: pixels(rgb, width, height, w, h) });
    previous = { width, rgb, embeddings };
  }
  const shape = [1, 1, labels.length];
  const { iou_scores, pred_masks } = await decoder.run({
    ...previous.embeddings,
    input_points: new ort.Tensor('float32', new Float32Array(points), [...shape, 2]),
    input_labels: new ort.Tensor('int64', new BigInt64Array(labels), shape),
  });
  const best = iou_scores.data.indexOf(Math.max(...iou_scores.data));
  const grid = pred_masks.data.subarray(best * 65536, (best + 1) * 65536),
    result = new Uint8Array(width * height);
  let left = 256, right = -1, topRow = 256, bottomRow = -1;
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] <= 0) continue;
    left = Math.min(left, i % 256);
    right = Math.max(right, i % 256);
    topRow = Math.min(topRow, i >> 8);
    bottomRow = i >> 8;
  }
  const x0 = Math.max(0, Math.floor(((left - 0.5) * 4 * width) / w - 0.5)),
    x1 = Math.min(width, Math.ceil(((right + 1.5) * 4 * width) / w)),
    y0 = Math.max(0, Math.floor(((topRow - 0.5) * 4 * height) / h - 0.5)),
    y1 = Math.min(height, Math.ceil(((bottomRow + 1.5) * 4 * height) / h));
  for (let y = y0; y < y1; y++) {
    const v = Math.max(0, ((y + 0.5) * h) / (4 * height) - 0.5),
      j = Math.floor(v),
      fy = v - j;
    const top = j * 256,
      bottom = Math.min(255, j + 1) * 256;
    for (let x = x0; x < x1; x++) {
      const u = Math.max(0, ((x + 0.5) * w) / (4 * width) - 0.5),
        a = Math.floor(u),
        b = Math.min(255, a + 1),
        fx = u - a;
      const l = grid[top + a] * (1 - fx) + grid[top + b] * fx,
        r = grid[bottom + a] * (1 - fx) + grid[bottom + b] * fx;
      result[y * width + x] = l * (1 - fy) + r * fy > 0 ? 1 : 0;
    }
  }
  iou_scores.dispose();
  pred_masks.dispose();
  return result;
}
