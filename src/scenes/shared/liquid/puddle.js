export const puddleWidth = 96;
export const puddleHeight = 128;
const cells = puddleWidth * puddleHeight;
const stepTime = 0.04;
const left = 0,
  right = puddleWidth - 1,
  top = puddleHeight - 1;

export class PuddleField {
  constructor({ x, y }) {
    this.x = x;
    this.y = y;
    this.water = new Float32Array(cells);
    this.delta = new Float32Array(cells);
    this.floor = new Float32Array(cells);
    this.pixels = new Uint8Array(cells);
    for (let j = 0; j < puddleHeight; j++) {
      for (let i = 0; i < puddleWidth; i++) {
        this.floor[j * puddleWidth + i] =
          0.012 * Math.sin(i * 0.77 + j * 0.3) +
          0.009 * Math.cos(j * 1.34 - i * 0.5) +
          0.005 * Math.sin(i * 2.13 + j * 1.81);
      }
    }
    this.version = 0;
    this.reset();
  }

  reset() {
    this.water.fill(0);
    this.pixels.fill(0);
    this.minX = right;
    this.minY = top;
    this.maxX = -1;
    this.maxY = -1;
    this.time = 0;
    this.dirty = false;
    this.version++;
  }

  deposit(x, y, volume) {
    const u = Math.min(right, Math.max(0, ((x - this.x[0]) * puddleWidth) / (this.x[1] - this.x[0]) - 0.5));
    const v = Math.min(top, Math.max(0, ((y - this.y[0]) * puddleHeight) / (this.y[1] - this.y[0]) - 0.5));
    const i = Math.floor(u),
      j = Math.floor(v);
    const i1 = Math.min(right, i + 1),
      j1 = Math.min(top, j + 1);
    const a = u - i,
      b = v - j;
    this.water[j * puddleWidth + i] += volume * (1 - a) * (1 - b);
    this.water[j * puddleWidth + i1] += volume * a * (1 - b);
    this.water[j1 * puddleWidth + i] += volume * (1 - a) * b;
    this.water[j1 * puddleWidth + i1] += volume * a * b;
    this.minX = Math.min(this.minX, i);
    this.minY = Math.min(this.minY, j);
    this.maxX = Math.max(this.maxX, i1);
    this.maxY = Math.max(this.maxY, j1);
    this.dirty = true;
  }

  exchange(a, b) {
    const water = this.water;
    const difference = water[a] + this.floor[a] - water[b] - this.floor[b];
    const from = difference > 0 ? a : b;
    const to = difference > 0 ? b : a;
    const pinning = water[to] > 0.012 ? 0.006 : 0.015 + 0.4 * Math.abs(this.floor[from] - this.floor[to]);
    const amount = Math.min(water[from] * 0.22, (Math.abs(difference) - pinning) * 0.18);
    if (amount <= 0.00015) return false;
    this.delta[from] -= amount;
    this.delta[to] += amount;
    return true;
  }

  update(dt) {
    if (!this.dirty) return;
    this.time += dt;
    if (this.time < stepTime - 1e-6) return;
    this.time = 0;
    const loX = Math.max(left, this.minX - 1),
      hiX = Math.min(right, this.maxX + 1);
    const loY = Math.max(0, this.minY - 1),
      hiY = Math.min(top, this.maxY + 1);
    let moving = false;
    for (let y = loY; y <= hiY; y++) {
      for (let x = loX; x <= hiX; x++) {
        const a = y * puddleWidth + x;
        if (x < hiX && this.exchange(a, a + 1)) moving = true;
        if (y < hiY && this.exchange(a, a + puddleWidth)) moving = true;
      }
    }
    for (let y = loY; y <= hiY; y++) {
      for (let x = loX; x <= hiX; x++) {
        const a = y * puddleWidth + x;
        const water = this.water[a] + this.delta[a];
        this.delta[a] = 0;
        this.water[a] = water;
        this.pixels[a] = Math.min(255, Math.round(water * 3000));
        if (water > 0.001) {
          this.minX = Math.min(this.minX, x);
          this.minY = Math.min(this.minY, y);
          this.maxX = Math.max(this.maxX, x);
          this.maxY = Math.max(this.maxY, y);
        }
      }
    }
    this.dirty = moving;
    this.version++;
  }

  snapshot() {
    return { version: this.version, pixels: this.maxX < 0 ? null : this.pixels };
  }
}
