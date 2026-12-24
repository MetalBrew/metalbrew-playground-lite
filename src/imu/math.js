export const norm = (v) => Math.hypot(...v);
export const add = (a, b) => a.map((x, i) => x + b[i]);
export const sub = (a, b) => a.map((x, i) => x - b[i]);
export const scale = (a, k) => a.map((x) => x * k);
export const mean = (values) => scale(values.reduce(add, [0, 0, 0]), 1 / values.length);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const unit = (q) => scale(q, 1 / (norm(q) || 1));
export const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

export function mul(a, b) {
  return [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
  ];
}

export function rotate(q, v) {
  return mul(mul(q, [0, ...v]), [q[0], -q[1], -q[2], -q[3]]).slice(1);
}

export function level(g) {
  const a = scale(g, 1 / (norm(g) || 1)),
    w = 1 + a[2];
  return w < 1e-8 ? [0, 1, 0, 0] : unit([w, a[1], -a[0], 0]);
}

export function integrate(q, omega, dt) {
  const n = norm(omega),
    theta = n * dt;
  return theta < 1e-12 ? q : unit(mul(q, [Math.cos(theta / 2), ...scale(omega, Math.sin(theta / 2) / n)]));
}
