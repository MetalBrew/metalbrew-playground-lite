const edgeTolerance = .00055, lineTolerance = .005;
const projected = Array.from({ length: 3 }, () => new Float64Array(5));

function clip(polygon, axis, bound, sign) {
  const result = [];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i + 1) % polygon.length];
    const p = (a[axis] - bound) * sign, q = (b[axis] - bound) * sign;
    if (p >= 0) result.push(a);
    if ((p < 0) !== (q < 0)) result.push(Array.from(a, (v, j) => v + (b[j] - v) * p / (p - q)));
  }
  return result;
}

function record(sections, piece, s, low, high) {
  let cut = sections.get(piece);
  if (!cut) {
    cut = { piece, s, spans: [] };
    sections.set(piece, cut);
  } else if (Math.abs(s - cut.s) > lineTolerance) return;
  const { spans } = cut;
  let i = 0;
  while (i < spans.length && spans[i][1] < low - edgeTolerance) i++;
  if (spans[i]?.[0] <= low && spans[i][1] >= high) return;
  let last = i;
  while (last < spans.length && spans[last][0] <= high + edgeTolerance) {
    low = Math.min(low, spans[last][0]); high = Math.max(high, spans[last][1]); last++;
  }
  spans.splice(i, last - i, [low, high]);
}

export function traceCut(sections, piece, size, before, after, t, edge, start, end, thickness) {
  const [length, width] = size, distance = end - start;
  if (distance < 1e-6) return;
  const padding = .002175 + thickness;
  const radius = piece.nodes[0].halfWidth;
  for (let i = 0; i < piece.index.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const k = piece.index[i + j], p = projected[j], at = k * 3;
      p[0] = (piece.uv[k * 2] - .5) * length;
      p[1] = (piece.uv[k * 2 + 1] - .5) * width;
      p[2] = before[at + 1] + (after[at + 1] - before[at + 1]) * t - start;
      p[3] = before[at] + (after[at] - before[at]) * t - edge;
      p[4] = before[at + 2] + (after[at + 2] - before[at + 2]) * t;
    }
    if (outside(2, -.00012, distance + .00012) || outside(3, -.00048, .00048) || outside(4, -padding, padding)) continue;
    let polygon = clip(projected, 2, -.00012, 1);
    polygon = clip(polygon, 2, distance + .00012, -1);
    polygon = clip(polygon, 3, -.00048, 1);
    polygon = clip(polygon, 3, .00048, -1);
    polygon = clip(polygon, 4, -padding, 1);
    polygon = clip(polygon, 4, padding, -1);
    if (polygon.length < 3) continue;
    const [u, v, w] = projected;
    const s1 = v[0] - u[0], s2 = w[0] - u[0], t1 = v[1] - u[1], t2 = w[1] - u[1];
    const x1 = v[3] - u[3], x2 = w[3] - u[3];
    const determinant = s1 * t2 - s2 * t1, slope = x1 * t2 - x2 * t1;
    if (Math.abs(slope) < .45 * Math.abs(determinant)) continue;
    const s = u[0] + ((s1 * x2 - s2 * x1) * u[1] - determinant * u[3]) / slope;
    let lo = Infinity, hi = -Infinity;
    for (const p of polygon) { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); }
    if (s - piece.nodes[0].s < .002 || piece.nodes.at(-1).s - s < .002 || hi - lo < 1e-6) continue;
    const nearest = piece.nodes.find(n => Math.abs(n.s - s) < .001);
    record(sections, piece, nearest?.s ?? s, lo <= -radius + edgeTolerance ? -radius : lo,
      hi >= radius - edgeTolerance ? radius : hi);
  }
}

function outside(axis, lo, hi) {
  const a = projected[0][axis], b = projected[1][axis], c = projected[2][axis];
  return Math.min(a, b, c) > hi || Math.max(a, b, c) < lo;
}

export function cutThrough({ piece, spans }) {
  const radius = piece.nodes[0].halfWidth;
  return spans.length === 1 && spans[0][0] <= -radius && spans[0][1] >= radius;
}
