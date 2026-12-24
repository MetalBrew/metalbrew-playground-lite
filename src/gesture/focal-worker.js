import { Matrix, SingularValueDecomposition } from 'ml-matrix';

const angleTolerance = 0.014;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => {
  const norm = Math.hypot(...a);
  return norm ? a.map((value) => value / norm) : a;
};

function imageLines({ data, width, height }) {
  const gray = new Float32Array(width * height);
  for (let i = 0; i < gray.length; i++)
    gray[i] = 0.299 * data[4 * i] + 0.587 * data[4 * i + 1] + 0.114 * data[4 * i + 2];
  const gx = new Float32Array(gray.length),
    gy = new Float32Array(gray.length),
    weight = new Float32Array(gray.length);
  const buckets = Array.from({ length: 128 }, () => []);
  const used = new Uint8Array(gray.length);
  for (let y = 0; y < height - 1; y++)
    for (let x = 0; x < width - 1; x++) {
      const i = y * width + x,
        bottom = i + width;
      const dx = gray[i + 1] + gray[bottom + 1] - gray[i] - gray[bottom];
      const dy = gray[bottom] + gray[bottom + 1] - gray[i] - gray[i + 1];
      const strength = Math.hypot(dx, dy);
      if (strength < 9) continue;
      gx[i] = dx / strength;
      gy[i] = dy / strength;
      weight[i] = Math.min(2, Math.sqrt(strength / 25));
      buckets[Math.min(127, Math.floor(strength / 3))].push(i);
    }

  const scale = width / 2,
    cx = (width - 2) / 2,
    cy = (height - 2) / 2;
  const minimumLength = Math.max(11, 0.029 * Math.max(width, height));
  const lines = [];
  for (let bin = buckets.length - 1; bin >= 3; bin--)
    for (const seed of buckets[bin]) {
      if (used[seed]) continue;
      const region = [seed];
      used[seed] = 1;
      let sumX = gx[seed],
        sumY = gy[seed],
        magnitude = 1;
      let mass = 0,
        x1 = 0,
        y1 = 0,
        xx = 0,
        xy = 0,
        yy = 0;
      for (let k = 0; k < region.length; k++) {
        const i = region[k],
          x = i % width,
          y = Math.floor(i / width),
          w = weight[i];
        mass += w;
        x1 += w * x;
        y1 += w * y;
        xx += w * x * x;
        xy += w * x * y;
        yy += w * y * y;
        const centerX = sumX / magnitude,
          centerY = sumY / magnitude;
        for (let r = Math.max(0, y - 1); r <= Math.min(height - 2, y + 1); r++)
          for (let c = Math.max(0, x - 1); c <= Math.min(width - 2, x + 1); c++) {
            const neighbor = r * width + c;
            if (used[neighbor] || gx[neighbor] * centerX + gy[neighbor] * centerY < 0.924) continue;
            used[neighbor] = 1;
            region.push(neighbor);
            sumX += gx[neighbor];
            sumY += gy[neighbor];
            magnitude = Math.hypot(sumX, sumY);
          }
      }
      if (region.length < minimumLength) continue;
      x1 /= mass;
      y1 /= mass;
      const varX = xx / mass - x1 * x1,
        varY = yy / mass - y1 * y1,
        covariance = xy / mass - x1 * y1;
      const angle = 0.5 * Math.atan2(2 * covariance, varX - varY);
      const tx = Math.cos(angle),
        ty = Math.sin(angle);
      const nx = -ty,
        ny = tx;
      if (Math.abs(nx * sumX + ny * sumY) < 0.92 * magnitude) continue;
      let low = 0,
        high = 0;
      for (const i of region) {
        const along = ((i % width) - x1) * tx + (Math.floor(i / width) - y1) * ty;
        low = Math.min(low, along);
        high = Math.max(high, along);
      }
      const length = high - low;
      const thickness = Math.sqrt(Math.max(0, nx * nx * varX + 2 * nx * ny * covariance + ny * ny * varY));
      if (length < minimumLength || thickness > Math.max(1.15, 0.03 * length)) continue;
      const x = (x1 - cx) / scale,
        y = (y1 - cy) / scale;
      const confidence = Math.min(1, mass / (1.25 * length)) / (1 + thickness ** 2);
      lines.push({
        normal: [nx, ny, -(nx * x + ny * y)],
        center: [x, y],
        weight: Math.sqrt(length / scale) * confidence,
      });
    }
  return lines.sort((a, b) => b.weight - a.weight).slice(0, 110);
}

function alignment(vp, line) {
  const dx = vp[0] - line.center[0] * vp[2],
    dy = vp[1] - line.center[1] * vp[2];
  return Math.abs(line.normal[0] * dx + line.normal[1] * dy) / Math.max(1e-8, Math.hypot(dx, dy));
}

function refine(lines, direction) {
  const rows = lines.map((line) => {
    const weight = Math.sqrt(line.weight / (1 + (alignment(direction, line) / 0.006) ** 2));
    return line.normal.map((value) => value * weight);
  });
  const svd = new SingularValueDecomposition(new Matrix(rows));
  return svd.diagonal[1] > 0.04 * svd.diagonal[0] ? svd.rightSingularVectors.getColumn(2) : null;
}

function directions(lines) {
  const hypotheses = [];
  for (let i = 0; i < lines.length; i++)
    for (let j = 0; j < i; j++) {
      const vp = unit(cross(lines[i].normal, lines[j].normal));
      if (vp.every((value) => value === 0)) continue;
      const weights = lines.map((line) => {
        const error = alignment(vp, line) / angleTolerance;
        return error < 1 ? line.weight * (1 - error * error) ** 2 : 0;
      });
      if (weights.filter(Boolean).length >= 4) hypotheses.push({ vp, weights });
    }
  const covered = new Float32Array(lines.length);
  const groups = [];
  for (let i = 0; i < 6; i++) {
    let best,
      bestScore = 0;
    for (const candidate of hypotheses) {
      const score = candidate.weights.reduce((sum, weight, k) => sum + Math.max(0, weight - covered[k]), 0);
      if (score > bestScore && groups.every(({ vp }) => Math.abs(dot(vp, candidate.vp)) < 0.996)) {
        best = candidate;
        bestScore = score;
      }
    }
    if (!best || bestScore < 0.5) break;
    const selected = lines.filter((_, k) => best.weights[k] > 0 && best.weights[k] > 0.5 * covered[k]);
    best.weights.forEach((weight, k) => {
      covered[k] = Math.max(weight, covered[k]);
    });
    if (selected.length < 4) continue;
    const vp = refine(selected, best.vp);
    if (!vp) continue;
    const subset = selected.filter((line) => alignment(vp, line) < angleTolerance);
    if (subset.length < 4) continue;
    const alternatives = [vp];
    for (let fold = 0; fold < 4; fold++) {
      const alternative = refine(
        subset.filter((_, k) => k % 4 !== fold),
        vp,
      );
      if (alternative) alternatives.push(alternative);
    }
    groups.push({
      vp,
      alternatives,
      weight: subset.reduce((sum, line) => sum + line.weight / (1 + (alignment(vp, line) / 0.006) ** 2), 0),
    });
  }
  return groups;
}

function focal(a, b) {
  if (Math.abs(a[2] * b[2]) < 0.0001) return NaN;
  return Math.sqrt(-(a[0] * b[0] + a[1] * b[1]) / (a[2] * b[2]));
}

function estimate(image) {
  const groups = directions(imageLines(image));
  const candidates = [];
  for (let i = 0; i < groups.length; i++)
    for (let j = 0; j < i; j++) {
      const a = groups[i],
        b = groups[j],
        value = focal(a.vp, b.vp);
      if (!(value > 0.52 && value < 4.6)) continue;
      const variations = a.alternatives.flatMap((u) => b.alternatives.map((v) => focal(u, v)));
      const valid = variations.filter(Number.isFinite).sort((u, v) => u - v);
      if (valid.length < 0.8 * variations.length || valid.length < 12) continue;
      const spread =
        (valid[Math.floor(0.9 * (valid.length - 1))] - valid[Math.floor(0.1 * (valid.length - 1))]) / value;
      if (spread > 0.46) continue;
      const ray = ([x, y, z]) => unit([x, y, value * z]);
      const axis = cross(ray(a.vp), ray(b.vp));
      const weight = Math.sqrt(a.weight * b.weight);
      let third = 0;
      for (let k = 0; k < groups.length; k++) {
        if (k === i || k === j) continue;
        const direction = groups[k];
        const alignment = Math.min(1, Math.abs(dot(ray(direction.vp), axis)));
        third = Math.max(
          third,
          (Math.exp(-(1 - alignment) / 0.004) * direction.weight) / (direction.weight + 0.35 * weight),
        );
      }
      candidates.push({ focalLength: value / 2, weight: (weight * (1 + 0.65 * third)) / (1 + 4 * spread) });
    }
  candidates.sort((a, b) => b.weight - a.weight);
  const [best, ...others] = candidates;
  if (
    !best ||
    others.some(
      (item) =>
        item.weight > 0.8 * best.weight && Math.abs(Math.log(item.focalLength / best.focalLength)) > 0.28,
    )
  )
    return null;
  return best;
}

self.onmessage = ({ data }) => {
  self.postMessage(estimate(data));
};
