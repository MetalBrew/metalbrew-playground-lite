import { drawRectified } from '../sim2real/rectify.js';

export function roiTracker(box, threshold) {
  let pattern, previous, shape, last;
  return async function update(frame) {
    const stamp = frame.sequence ?? frame.time;
    if (stamp != null && stamp === last) return;
    const jpeg = frame.jpeg;
    const image = jpeg && (await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' })));
    const { width: w, height: h } = image || frame;
    let pixels = frame.rgb;
    if (image) {
      try {
        const ctx = new OffscreenCanvas(w, h).getContext('2d');
        if (frame.intrinsics) drawRectified(ctx, image, frame.intrinsics);
        else ctx.drawImage(image, 0, 0);
        pixels = ctx.getImageData(0, 0, w, h).data;
      } finally {
        image.close();
      }
    }
    const channels = jpeg ? 4 : 3;
    const gray = new Uint8Array(w * h);
    for (let i = 0; i < gray.length; i++) {
      const k = i * channels;
      gray[i] = (pixels[k] + 2 * pixels[k + 1] + pixels[k + 2]) >>> 2;
    }
    if (!pattern) {
      const [x, y, bw, bh] = box.map(Math.round);
      if (bw < 4 || bh < 4 || x < 0 || y < 0 || x + bw > w || y + bh > h)
        throw Error('Select a larger textured box inside the camera frame');
      const offsets = [];
      for (let j = 0; j < bh; j += Math.ceil(bh / 18))
        for (let i = 0; i < bw; i += Math.ceil(bw / 18)) offsets.push(j * w + i);
      const ref = offsets.map((i) => gray[y * w + x + i]);
      const mean = ref.reduce((sum, v) => sum + v, 0) / ref.length;
      const norm = Math.hypot(...ref.map((v) => v - mean));
      if (norm < 4 * Math.sqrt(ref.length)) throw Error('Low contrast. Include a visible edge');
      pattern = { offsets, weights: ref.map((v) => (v - mean) / norm), bw, bh };
      shape = [w, h];
      previous = [x, y];
    }
    if (shape.some((v, i) => v !== [w, h][i])) throw Error('Camera resolution changed. Restart track');
    const { offsets, weights, bw, bh } = pattern;
    const [px, py] = previous;
    let score = -1,
      best = previous;
    // Search native pixels at a coarse stride, then refine to the nearest pixel.
    const stride = Math.max(1, Math.min(Math.round(Math.max(w, h) / 384), Math.floor(Math.min(bw, bh) / 6)));
    function search(cx, cy, radius, step) {
      const top = cy - Math.min(radius, Math.floor(cy / step) * step);
      const left = cx - Math.min(radius, Math.floor(cx / step) * step);
      for (let y = top; y <= Math.min(h - bh, cy + radius); y += step) {
        for (let x = left; x <= Math.min(w - bw, cx + radius); x += step) {
          let sum = 0,
            squares = 0,
            dot = 0;
          for (let i = 0; i < offsets.length; i++) {
            const v = gray[y * w + x + offsets[i]];
            sum += v;
            squares += v * v;
            dot += v * weights[i];
          }
          const variance = squares - (sum * sum) / offsets.length;
          if (variance < 4 * offsets.length) continue;
          const candidate = dot / Math.sqrt(variance);
          if (
            candidate > score + 1e-7 ||
            (Math.abs(candidate - score) < 1e-7 &&
              (x - px) ** 2 + (y - py) ** 2 < (best[0] - px) ** 2 + (best[1] - py) ** 2)
          ) {
            score = candidate;
            best = [x, y];
          }
        }
      }
    }
    search(px, py, 32 * stride, stride);
    if (stride > 1) search(best[0], best[1], stride, 1);
    last = stamp;
    const lost = score < threshold;
    if (!lost) previous = best;
    return {
      sequence: frame.sequence,
      time: frame.time,
      lost,
      score: +score.toFixed(3),
      box: lost ? null : [...best, bw, bh],
    };
  };
}
