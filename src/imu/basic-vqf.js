import { add, scale, rotate, mul, unit, level, integrate, norm } from './math.js';

export class BasicVQF {
  constructor(samplePeriod = 1 / 60, tau = 3) {
    this.ts = samplePeriod;
    this.tau = tau;
    this.gyr = [1, 0, 0, 0];
    this.acc = [1, 0, 0, 0];
    this.count = 0;
    this.sum = [0, 0, 0];
    this.state = null;
    const c = Math.tan((Math.SQRT2 / 2 / tau) * samplePeriod),
      d = c * c + Math.SQRT2 * c + 1,
      b0 = (c * c) / d;
    this.b = [b0, 2 * b0, b0];
    this.a = [(2 * (c * c - 1)) / d, (1 - Math.SQRT2 * c + c * c) / d];
  }
  update(omega, acc, dt = this.ts) {
    this.gyr = integrate(this.gyr, omega, dt);
    if (!norm(acc)) return this.quaternion;
    const v = rotate(this.gyr, acc);
    let filtered;
    if (!this.state) {
      this.sum = add(this.sum, v);
      this.count++;
      filtered = scale(this.sum, 1 / this.count);
      if (this.count * this.ts >= this.tau)
        this.state = filtered.map((x) => [x * (1 - this.b[0]), x * (this.b[2] - this.a[1])]);
    } else
      filtered = v.map((x, i) => {
        const z = this.state[i],
          y = this.b[0] * x + z[0];
        z[0] = this.b[1] * x - this.a[0] * y + z[1];
        z[1] = this.b[2] * x - this.a[1] * y;
        return y;
      });
    this.acc = unit(mul(level(rotate(this.acc, filtered)), this.acc));
    return this.quaternion;
  }
  get quaternion() {
    return unit(mul(this.acc, this.gyr));
  }
}
