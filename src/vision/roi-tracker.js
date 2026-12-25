// Fixed reference prevents a patch from gradually drifting onto the background.
// Work in a small image but report raw, full-resolution pixels.
export function roiTracker(box, threshold) {
  let pattern, previous, shape, last;
  return async function update(frame) {
    const stamp = frame.sequence ?? frame.time;
    if (stamp != null && stamp === last) return;
    const jpeg = frame.jpeg;
    const image = jpeg && (await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' })));
    const { width, height } = image || frame;
    const scale = Math.min(1, 384 / Math.max(width, height));
    const w = Math.round(width * scale),
      h = Math.round(height * scale);
    let pixels = frame.rgb;
    if (image) {
      try {
        const ctx = new OffscreenCanvas(w, h).getContext('2d');
        ctx.drawImage(image, 0, 0, w, h);
        pixels = ctx.getImageData(0, 0, w, h).data;
      } finally {
        image.close();
      }
    }
    const sx = w / (frame.sourceWidth ?? width),
      sy = h / (frame.sourceHeight ?? height);
    const channels = jpeg ? 4 : 3;
    const gray = new Uint8Array(w * h);
    for (let i = 0; i < gray.length; i++) {
      const k = i * channels;
      gray[i] = (pixels[k] + 2 * pixels[k + 1] + pixels[k + 2]) >>> 2;
    }
    if (!pattern) {
      const [x, y, bw, bh] = box.map((v, i) => Math.round(v * (i % 2 ? sy : sx)));
      if (bw < 4 || bh < 4 || x < 0 || y < 0 || x + bw > w || y + bh > h)
        throw Error('Select a larger textured box inside the raw frame');
      const offsets = [];
      for (let j = 0; j < bh; j += Math.ceil(bh / 18))
        for (let i = 0; i < bw; i += Math.ceil(bw / 18)) offsets.push(j * w + i);
      const ref = offsets.map((i) => gray[y * w + x + i]);
      const mean = ref.reduce((sum, v) => sum + v, 0) / ref.length;
      const norm = Math.hypot(...ref.map((v) => v - mean));
      if (norm < 4 * Math.sqrt(ref.length)) throw Error('Low contrast. Include a visible edge');
      pattern = { offsets, weights: ref.map((v) => (v - mean) / norm), bw, bh };
      shape = [w, h, sx, sy];
      previous = [x, y];
    }
    if (shape.some((v, i) => v !== [w, h, sx, sy][i]))
      throw Error('Camera resolution changed. Restart track');
    const { offsets, weights, bw, bh } = pattern;
    const [px, py] = previous;
    let score = -1,
      best = previous;
    const radius = 32;
    for (let y = Math.max(0, py - radius); y <= Math.min(h - bh, py + radius); y++) {
      for (let x = Math.max(0, px - radius); x <= Math.min(w - bw, px + radius); x++) {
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
    last = stamp;
    const lost = score < threshold;
    if (!lost) previous = best;
    const xy = lost ? null : [Math.round(best[0] / sx), Math.round(best[1] / sy)];
    return {
      sequence: frame.sequence,
      time: frame.time,
      lost,
      score: +score.toFixed(3),
      box: xy && [...xy, ...box.slice(2)],
    };
  };
}
