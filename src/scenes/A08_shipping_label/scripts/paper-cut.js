const edgePadding = 0.00048,
  normalPadding = 0.0032,
  minimumSpacing = 0.002;

function clip(polygon, distance) {
  const result = [];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i],
      b = polygon[(i + 1) % polygon.length];
    const p = distance(a),
      q = distance(b);
    if (p >= 0) result.push(a);
    if (p < 0 !== q < 0) result.push(a.map((value, j) => value + ((b[j] - value) * p) / (p - q)));
  }
  return result;
}

export function cutStationInSector(piece, [length, width], vertices, sector, thickness) {
  const { heel, tip, edge, moving, slope, plane } = sector;
  const clearance = normalPadding + thickness;
  const start = piece.nodes[0].s,
    end = piece.nodes.at(-1).s;
  if (end - start <= 2 * minimumSpacing) return null;
  const limits = [
    (p) => p[1] - heel,
    (p) => tip - p[1],
    (p) => p[0] - edge + edgePadding,
    (p) => moving + slope * p[1] - p[0] + edgePadding,
    (p) => p[2] - plane + clearance,
    (p) => plane + clearance - p[2],
  ];
  let station = null,
    best = Infinity;
  for (let i = 0; i < piece.index.length; i += 3) {
    const triangle = [];
    for (let j = 0; j < 3; j++) {
      const k = piece.index[i + j],
        at = k * 3;
      triangle.push([
        vertices[at],
        vertices[at + 1],
        vertices[at + 2],
        (piece.uv[k * 2] - 0.5) * length,
        (piece.uv[k * 2 + 1] - 0.5) * width,
      ]);
    }
    let patch = triangle;
    for (const limit of limits) {
      patch = clip(patch, limit);
      if (!patch.length) break;
    }
    if (!patch.length) continue;
    const point = patch[0].map((_, j) => patch.reduce((sum, p) => sum + p[j], 0) / patch.length);
    const score = Math.abs(point[2] - plane) + 0.25 * Math.abs(point[0] - edge);
    if (score >= best) continue;
    const [a, b, c] = triangle;
    const s1 = b[3] - a[3],
      s2 = c[3] - a[3],
      u1 = b[4] - a[4],
      u2 = c[4] - a[4];
    const x1 = b[0] - a[0],
      x2 = c[0] - a[0];
    const determinant = s1 * u2 - s2 * u1,
      cross = x1 * u2 - x2 * u1;
    const transverse = Math.abs(cross) > 0.45 * Math.abs(determinant);
    const s = transverse ? point[3] + (point[4] * (s1 * x2 - s2 * x1)) / cross : point[3];
    station = s > start && s < end ? s : point[3];
    best = score;
  }
  if (station === null || station - start < minimumSpacing || end - station < minimumSpacing) return null;
  for (const n of piece.nodes) if (Math.abs(n.s - station) < minimumSpacing) return n.s;
  return station;
}
