export class BoxQP {
  constructor(mj, n) {
    this.mj = mj;
    this.x = new mj.DoubleBuffer(n);
    this.work = new mj.DoubleBuffer(n * (n + 7));
    this.H = new Float64Array(n * n);
    this.g = new Float64Array(n);
    this.lower = new Float64Array(n);
    this.upper = new Float64Array(n).fill(Infinity);
  }

  solve() {
    const { mj, x, work, H, g, lower, upper } = this;
    x.GetView().fill(0);
    if (mj.mju_boxQP(x, work, null, H, g, lower, upper) < 0) return null;
    const result = x.GetView();
    return result.every(Number.isFinite) ? result : null;
  }

  dispose() {
    this.x.delete();
    this.work.delete();
  }
}

export class Projection {
  constructor(mj, size, weights, coupled = []) {
    this.mj = mj;
    this.inverse = Float64Array.from({ length: size }, (_, i) => (weights ? 1 / weights[i] : 1));
    this.result = new Float64Array(size);
    this.reserve(size + coupled.length + 16);
    for (let i = 0; i < size; i++) this.matrix[i * size + i] = 1;
    coupled.forEach(({ row }, i) => this.matrix.set(row, (size + i) * size));
    this.allocate(4);
  }

  reserve(count) {
    if (this.lower && count <= this.lower.length) return;
    const capacity = Math.max(count, (this.lower?.length ?? 0) * 2);
    const matrix = new Float64Array(capacity * this.result.length);
    const lower = new Float64Array(capacity);
    const upper = new Float64Array(capacity).fill(Infinity);
    if (this.lower) {
      matrix.set(this.matrix);
      lower.set(this.lower);
      upper.set(this.upper);
    }
    this.matrix = matrix;
    this.lower = lower;
    this.upper = upper;
  }

  allocate(n) {
    this.qp?.dispose();
    this.qp = new BoxQP(this.mj, n);
    this.active = new Int32Array(n);
    this.scale = new Float64Array(n);
  }

  solve(target, count) {
    const { inverse, result, matrix, lower, upper, active, scale } = this;
    const { H, g } = this.qp;
    const n = inverse.length;
    const width = g.length;
    result.set(target);
    H.fill(0);
    g.fill(0);
    for (let i = 0; i < width; i++) H[i * width + i] = 1 + 1e-12;
    for (let k = 0; ; k++) {
      let worst = 1e-8,
        row = -1,
        sign;
      for (let i = 0; i < count; i++) {
        let value = i < n ? result[i] : 0;
        if (i >= n) for (let j = 0; j < n; j++) value += matrix[i * n + j] * result[j];
        const gap = Math.max(lower[i] - value, value - upper[i]);
        if (gap > worst) {
          worst = gap;
          row = i;
          sign = value < lower[i] ? 1 : -1;
        }
      }
      if (row < 0) return result;
      if (k === width) {
        this.allocate(width * 2);
        return this.solve(target, count);
      }
      const start = row * n;
      let norm = 0,
        offset = -(sign > 0 ? lower[row] : upper[row]);
      for (let j = 0; j < n; j++) {
        const a = matrix[start + j];
        norm += a * a * inverse[j];
        offset += a * target[j];
      }
      if (!norm) return null;
      active[k] = start;
      scale[k] = sign / Math.sqrt(norm);
      g[k] = offset * scale[k];
      for (let i = 0; i < k; i++) {
        if (active[i] === start && scale[i] === scale[k]) return null;
        let dot = 0;
        for (let j = 0; j < n; j++) dot += matrix[start + j] * matrix[active[i] + j] * inverse[j];
        H[k * width + i] = dot * scale[i] * scale[k];
      }
      const dual = this.qp.solve();
      if (!dual) return null;
      result.set(target);
      for (let i = 0; i <= k; i++) {
        const factor = dual[i] * scale[i];
        for (let j = 0; j < n; j++) result[j] += factor * matrix[active[i] + j] * inverse[j];
      }
      if (!result.every(Number.isFinite)) return null;
    }
  }

  dispose() {
    this.qp.dispose();
  }
}
