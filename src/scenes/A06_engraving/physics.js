import { msg } from '../../locales/index.js';
import { Matrix4, Quaternion, Vector3 } from 'three';

const surfaces = ['sphere', 'wave', 'compound', 'cylinder'];
const surfaceNames = surfaces.map((key) => msg.engraving[key]);

function height(x, y, surface) {
  const u = x - 0.43, v = y + 0.13;
  if (surface === 'sphere') return 0.843 + Math.sqrt(Math.max(0.42 ** 2 - u * u - v * v, 1e-8)) - 0.42;
  if (surface === 'wave') return 0.818 + 0.014 * Math.sin(22 * u) * Math.cos(20 * v);
  if (surface === 'compound') return 0.813 + 0.012 * Math.sin(25 * u + 8 * v) + 0.012 * Math.cos(20 * v - 6 * u) + 0.2 * u * v;
  return 0.808 + 0.035 * (1 - (v / 0.17) ** 2);
}

function normal(x, y, surface) {
  const u = x - 0.43, v = y + 0.13;
  let dx = 0, dy = 0;
  if (surface === 'sphere') { const r = Math.sqrt(Math.max(0.42 ** 2 - u * u - v * v, 1e-8)); dx = -u / r; dy = -v / r; }
  else if (surface === 'wave') { dx = 0.308 * Math.cos(22 * u) * Math.cos(20 * v); dy = -0.28 * Math.sin(22 * u) * Math.sin(20 * v); }
  else if (surface === 'compound') { dx = 0.3 * Math.cos(25 * u + 8 * v) + 0.072 * Math.sin(20 * v - 6 * u) + 0.2 * v; dy = 0.096 * Math.cos(25 * u + 8 * v) - 0.24 * Math.sin(20 * v - 6 * u) + 0.2 * u; }
  else dy = -0.07 * v / 0.17 ** 2;
  return new Vector3(-dx, -dy, 1).normalize();
}

export class Engraving {
  constructor(runtime) {
    this.runtime = runtime;
    this.surface = 'sphere';
    this.text = 'M';
    const { position, quaternion } = runtime.meta.tool;
    this.mountInverse = new Matrix4().compose(new Vector3(...position), new Quaternion(quaternion[1], quaternion[2], quaternion[3], quaternion[0]), new Vector3(1, 1, 1)).invert();
    this.reset();
  }
  get stock() {
    const { model, meta } = this.runtime;
    const { rows, cols, id } = meta.field;
    const address = model.hfield_adr[id];
    return model.hfield_data.subarray(address, address + rows * cols);
  }
  reset() {
    const { model, meta } = this.runtime;
    const { rows, cols } = meta.field;
    const stock = this.stock;
    this.original = new Float64Array(rows * cols);
    for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
      const z = height(0.315 + col / (cols - 1) * 0.23, -0.3 + row / (rows - 1) * 0.34, this.surface);
      stock[row * cols + col] = (z - 0.748) / 0.1;
      this.original[row * cols + col] = z;
    }
    this.running = false;
    this.index = 0;
    this.fraction = 0;
    this.runtime.hands[1][0] = 0.65;
    this.status = msg.engraving.run;
    this.runtime.collision.model.hfield_data.set(model.hfield_data);
  }
  carve() {
    if (!this.running) return;
    const { data, meta, model } = this.runtime;
    const [x, y, z] = data.site_xpos.subarray(meta.tip * 3, meta.tip * 3 + 3);
    if (Math.abs(x - 0.43) >= 0.115 || Math.abs(y + 0.13) >= 0.17) return;
    const z0 = height(x, y, this.surface), n = normal(x, y, this.surface);
    const b = meta.tip * 9, R = data.site_xmat;
    if (z > z0 + 0.0002 || z < z0 - 0.007 || -(R[b] * n.x + R[b + 3] * n.y + R[b + 6] * n.z) < 0.9994) return;
    const { rows, cols } = meta.field;
    const stock = this.stock;
    const query = this.runtime.collision.model.hfield_data, address = model.hfield_adr[meta.field.id];
    const col = Math.round((x - 0.315) / 0.23 * (cols - 1)), row = Math.round((y + 0.3) / 0.34 * (rows - 1));
    for (let r = Math.max(0, row - 3); r < Math.min(rows, row + 4); r++) for (let c = Math.max(0, col - 3); c < Math.min(cols, col + 4); c++) {
      const dx = 0.315 + c / (cols - 1) * 0.23 - x, dy = -0.3 + r / (rows - 1) * 0.34 - y;
      if (dx * dx + dy * dy > 0.002 ** 2) continue;
      const i = r * cols + c;
      const cut = Math.max(z - (n.x * dx + n.y * dy) / n.z, this.original[i] - 0.006);
      stock[i] = Math.min(stock[i], (cut - 0.748) / 0.1);
      query[address + i] = stock[i];
    }
  }
}



export function initialize(runtime) { runtime.engraving = new Engraving(runtime); }
export function resetAfter(runtime) { runtime.engraving.reset(); }
export function step(runtime) { runtime.engraving.carve(); }
export function status(runtime, status) {
  status.engraving = runtime.engraving.running ? msg.engraving.running : msg.engraving.waiting;
}

export function stop(runtime) { runtime.engraving.running = false; }
export const precisionIK = true;
export const notebook = {
  configuration(runtime) {
    const tool = runtime.meta.tool;
    const elements = runtime.engraving.mountInverse.elements;
    const inverse = Array.from({ length: 4 }, (_, row) => Array.from({ length: 4 }, (_, col) => elements[col * 4 + row]));
    return { surface: msg.engraving[runtime.engraving.surface], surfaces: surfaceNames, tool: { tip: tool.tip, inverse } };
  },
  surface(runtime, value) {
    const surface = surfaces[surfaceNames.indexOf(value)];
    if (!surface) throw new Error(msg.engraving.unknown);
    runtime.engraving.surface = surface; runtime.engraving.reset();
  },
  sample(runtime, xy) {
    if (!Array.isArray(xy) || xy.length !== 2 || !xy.every(Number.isFinite)) throw new Error(msg.engraving.coordinates);
    return { height: height(...xy, runtime.engraving.surface), normal: normal(...xy, runtime.engraving.surface).toArray() };
  },
  reset: resetAfter,
  cutting(runtime, enabled) { runtime.engraving.running = !!enabled; },
};
export function checkpoint(runtime) { return { stock: Array.from(runtime.engraving.stock), surface: runtime.engraving.surface }; }
export function restore(runtime, saved) {
  runtime.engraving.surface = saved.surface; runtime.engraving.reset(); runtime.engraving.stock.set(saved.stock);
  runtime.collision.model.hfield_data.set(runtime.model.hfield_data);
}
export function field(runtime, buffer) {
  const value = buffer || { geom: runtime.meta.field.geom, values: new Float32Array(runtime.engraving.stock.length) };
  value.values.set(runtime.engraving.stock); return value;
}
