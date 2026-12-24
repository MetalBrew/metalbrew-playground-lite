import { msg } from '../../locales/index.js';
const detectionSize = 416,
  poseWidth = 192,
  poseHeight = 256;
const jointCount = 17,
  frameSize = jointCount * 3,
  windowSize = 81;
const strides = [8, 16, 32];
const leftRight = [0, 4, 5, 6, 1, 2, 3, 7, 8, 9, 10, 14, 15, 16, 11, 12, 13];
const cocoMap = [0, 0, 0, 0, 0, 11, 14, 12, 15, 13, 16, 4, 1, 5, 2, 6, 3];
const mean = [123.675, 116.28, 103.53],
  std = [58.395, 57.12, 57.375];
const threshold = 0.3;
const average = (...values) => values.reduce((sum, value) => sum + value, 0) / values.length;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function tensorFromImage(rgba, buffer, rgb) {
  const length = rgba.length / 4;
  for (let channel = 0; channel < 3; channel++) {
    const output = channel * length;
    for (let pixel = 0; pixel < length; pixel++) {
      const i = pixel * 4;
      buffer[output + pixel] = rgb
        ? (rgba[i + channel] - mean[channel]) / std[channel]
        : rgba[i + 2 - channel];
    }
  }
}

function overlap(a, b) {
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return (w * h) / Math.max(1, a.w * a.h + b.w * b.h - w * h);
}

function person(output, scale, width, height, previous) {
  let best,
    priority = 0,
    i = 0;
  for (const stride of strides) {
    const grid = detectionSize / stride;
    for (let y = 0; y < grid; y++)
      for (let x = 0; x < grid; x++, i += 85) {
        const score = output[i + 4] * output[i + 5];
        if (score < 0.27) continue;
        const w = (Math.exp(output[i + 2]) * stride) / scale,
          h = (Math.exp(output[i + 3]) * stride) / scale;
        const cx = ((output[i] + x) * stride) / scale,
          cy = ((output[i + 1] + y) * stride) / scale;
        if (cx < 0 || cx > width || cy < 0 || cy > height) continue;
        const box = { x: cx - w / 2, y: cy - h / 2, w, h };
        const size = Math.sqrt(clamp(w / width, 0, 1) * clamp(h / height, 0, 1));
        const value =
          score * (0.4 + size) * (1 - 0.25 * Math.abs((2 * cx) / width - 1)) +
          (previous ? 0.9 * overlap(box, previous) : 0);
        if (value > priority) {
          priority = value;
          best = box;
        }
      }
  }
  return best;
}

function peak(data, index, size) {
  let best = index;
  for (let i = index + 1; i < index + size; i++) if (data[i] > data[best]) best = i;
  return [best - index, data[best]];
}

function pose2d(result, region, width, height) {
  const xData = result.simcc_x.data,
    yData = result.simcc_y.data;
  const values = new Float32Array(frameSize);
  for (let joint = 0; joint < jointCount; joint++) {
    const [x, a] = peak(xData, 2 * poseWidth * joint, 2 * poseWidth);
    const [y, b] = peak(yData, 2 * poseHeight * joint, 2 * poseHeight);
    values.set(
      [
        (region.x + (x / (2 * poseWidth)) * region.w) / width,
        (region.y + (y / (2 * poseHeight)) * region.h) / height,
        clamp(Math.min(a, b), 0, 1),
      ],
      joint * 3,
    );
  }
  return values;
}

export function createPoseEstimator(ort, detector, estimator, mirrored = false) {
  const detCanvas = new OffscreenCanvas(detectionSize, detectionSize),
    poseCanvas = new OffscreenCanvas(poseWidth, poseHeight);
  const det = detCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
  const pose = poseCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
  const detBuffer = new Float32Array(3 * detectionSize ** 2),
    poseBuffer = new Float32Array(3 * poseHeight * poseWidth);
  const detInput = new ort.Tensor('float32', detBuffer, [1, 3, detectionSize, detectionSize]);
  const poseInput = new ort.Tensor('float32', poseBuffer, [1, 3, poseHeight, poseWidth]);
  let box,
    misses = 0,
    frame = 0;
  return async (image) => {
    const { width, height } = image;
    if (frame++ % 5 === 0 || !box) {
      const scale = detectionSize / Math.max(width, height);
      det.fillStyle = '#727272';
      det.fillRect(0, 0, detectionSize, detectionSize);
      const scaledWidth = Math.round(width * scale),
        scaledHeight = Math.round(height * scale);
      if (mirrored) det.setTransform(-1, 0, 0, 1, scaledWidth, 0);
      det.drawImage(image, 0, 0, scaledWidth, scaledHeight);
      if (mirrored) det.resetTransform();
      tensorFromImage(det.getImageData(0, 0, detectionSize, detectionSize).data, detBuffer, false);
      const output = (await detector.run({ images: detInput })).output;
      const next = person(output.data, scale, width, height, box);
      output.dispose();
      if (next) {
        box = next;
        misses = 0;
      } else if (++misses >= 3) box = null;
    }
    const source = box ?? { x: 0, y: 0, w: width, h: height };
    const w = 1.25 * Math.max(source.w, (source.h * poseWidth) / poseHeight),
      h = (w * poseHeight) / poseWidth;
    const region = { x: source.x + (source.w - w) / 2, y: source.y + (source.h - h) / 2, w, h };
    pose.clearRect(0, 0, poseWidth, poseHeight);
    if (mirrored) pose.setTransform(-1, 0, 0, 1, poseWidth, 0);
    pose.drawImage(
      image,
      mirrored ? width - (region.x + w) : region.x,
      region.y,
      w,
      h,
      0,
      0,
      poseWidth,
      poseHeight,
    );
    tensorFromImage(pose.getImageData(0, 0, poseWidth, poseHeight).data, poseBuffer, true);
    const result = await estimator.run({ input: poseInput });
    const points = pose2d(result, region, width, height);
    Object.values(result).forEach((value) => value.dispose());
    return points;
  };
}

function repairedImagePoints(xy) {
  const result = xy.slice(),
    count = xy.length / frameSize;
  for (let joint = 0; joint < jointCount; joint++) {
    let prior = -1;
    for (let frame = 0; frame < count; frame++) {
      const i = frame * frameSize + joint * 3;
      if (xy[i + 2] < threshold) continue;
      for (let gap = prior + 1; gap < frame; gap++) {
        const a = prior < 0 ? i : prior * frameSize + joint * 3;
        const b = gap * frameSize + joint * 3,
          fraction = (gap - prior) / (frame - prior);
        for (let k = 0; k < 2; k++) result[b + k] = xy[a + k] + (xy[i + k] - xy[a + k]) * fraction;
      }
      prior = frame;
    }
    if (prior < 0) continue;
    const value = prior * frameSize + joint * 3;
    for (let gap = prior + 1; gap < count; gap++) {
      const b = gap * frameSize + joint * 3;
      result[b] = xy[value];
      result[b + 1] = xy[value + 1];
    }
  }
  return result;
}

function modelInput(xy, aspect) {
  const points = repairedImagePoints(xy),
    result = new Float32Array(points.length);
  for (let offset = 0; offset < points.length; offset += frameSize) {
    const x = (j) => points[offset + j * 3],
      y = (j) => points[offset + j * 3 + 1],
      c = (j) => points[offset + j * 3 + 2];
    const set = (j, a, b, s) => result.set([a * 2 - 1, (b * 2 - 1) * aspect, s], offset + j * 3);
    const sx = average(x(5), x(6)),
      sy = average(y(5), y(6));
    const hx = average(x(11), x(12)),
      hy = average(y(11), y(12));
    const head = y(1) + y(2) - y(0),
      tx = sx + (x(0) - sx) / 3;
    const ty = sy + (y(0) - sy) / 3 - ((average(y(1), y(2)) - y(0)) * 2) / 3;
    for (const joint of [0, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])
      set(cocoMap[joint], x(joint), y(joint), c(joint));
    set(0, hx, hy, average(c(11), c(12)));
    set(7, average(sx, hx) + sx - tx, average(sy, hy), average(c(5), c(6), c(11), c(12)));
    set(8, tx, ty, average(c(5), c(6)));
    set(9, 0.75 * x(0) + 0.25 * sx, 0.75 * y(0) + 0.25 * sy, c(0));
    set(10, average(x(1), x(2), x(3), x(4)), head, average(c(1), c(2), c(3), c(4)));
  }
  return result;
}

function flip(source, destination) {
  for (let t = 0; t < source.length; t += frameSize)
    for (let j = 0; j < jointCount; j++) {
      const p = t + leftRight[j] * 3,
        q = t + j * 3;
      destination[q] = -source[p];
      destination[q + 1] = source[p + 1];
      destination[q + 2] = source[p + 2];
    }
}

export async function liftPose(ort, model, xy, aspect, report) {
  const count = xy.length / frameSize;
  let identified = 0;
  for (let i = 0; i < xy.length; i += frameSize) {
    if (xy[i + 17] >= threshold && xy[i + 20] >= threshold) identified++;
  }
  if (!count || identified < Math.min(count, Math.max(1, Math.min(12, Math.ceil(count * 0.1)))))
    throw new Error(msg.video.noBody);
  const input = modelInput(xy, aspect),
    result = new Float32Array(input.length),
    weights = new Float32Array(count);
  const last = Math.max(0, count - windowSize),
    starts = [];
  const spans = Math.ceil(last / 40);
  for (let i = 0; i <= spans; i++) starts.push(spans ? Math.round((i * last) / spans) : 0);
  const clip = new Float32Array(windowSize * frameSize),
    mirrored = clip.slice(),
    reflected = clip.slice();
  async function infer(values) {
    const tensor = new ort.Tensor('float32', values, [1, windowSize, jointCount, 3]);
    try {
      return (await model.run({ pose2d: tensor })).pose3d;
    } finally {
      tensor.dispose();
    }
  }
  for (const [index, start] of starts.entries()) {
    const available = Math.min(windowSize, count - start);
    clip.set(input.subarray(start * frameSize, (start + available) * frameSize));
    if (available < windowSize) {
      const final = input.subarray(-frameSize);
      for (let frame = available; frame < windowSize; frame++) clip.set(final, frame * frameSize);
    }
    flip(clip, mirrored);
    const direct = await infer(clip);
    try {
      const reflectedPose = await infer(mirrored);
      flip(reflectedPose.data, reflected);
      reflectedPose.dispose();
      const estimate = direct.data;
      for (let frame = 0; frame < Math.min(windowSize, count - start); frame++) {
        const from = frame * frameSize,
          dest = (start + frame) * frameSize;
        const weight = Math.min(frame + 1, windowSize - frame);
        weights[start + frame] += weight;
        for (let k = 0; k < frameSize; k++) {
          const root = from + (k % 3);
          result[dest + k] +=
            0.5 * weight * (estimate[from + k] - estimate[root] + reflected[from + k] - reflected[root]);
        }
      }
    } finally {
      direct.dispose();
    }
    report((index + 1) / starts.length);
  }
  for (let i = 0; i < result.length; i++) result[i] /= weights[Math.floor(i / frameSize)];
  if (!result.every(Number.isFinite)) throw new Error(msg.video.invalidPose);
  return result;
}
