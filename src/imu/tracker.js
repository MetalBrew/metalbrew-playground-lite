import { msg } from '../locales/index.js';
import { BasicVQF } from './basic-vqf.js';
import { add, sub, scale, mean, norm, rotate, median, clamp } from './math.js';

function kalman() {
  return { velocity: 0, bias: 0, p00: 0.01, p01: 0, p10: 0, p11: 0.01 };
}

function step(state, acceleration, dt, weight) {
  const velocity = state.velocity + (acceleration - state.bias) * dt;
  const p00 = state.p00 - dt * (state.p01 + state.p10) + dt * dt * state.p11 + 0.25 * dt * dt;
  const p01 = state.p01 - dt * state.p11,
    p10 = state.p10 - dt * state.p11,
    p11 = state.p11 + 0.00001 * dt;
  if (weight) {
    const variance = p00 + 0.12 ** 2 / (weight * dt),
      k0 = p00 / variance,
      k1 = p10 / variance;
    state.velocity = velocity * (1 - k0);
    state.bias = clamp(state.bias - k1 * velocity, -0.35, 0.35);
    state.p00 = p00 * (1 - k0);
    state.p01 = p01 * (1 - k0);
    state.p10 = p10 - k1 * p00;
    state.p11 = p11 - k1 * p01;
  } else {
    state.velocity = velocity;
    state.p00 = p00;
    state.p01 = p01;
    state.p10 = p10;
    state.p11 = p11;
  }
}

export class InertialTracker {
  constructor(frames) {
    if (frames.length < 20) throw new Error(msg.imu.tooFewSamples);
    const gravity = mean(frames.map((r) => r.ag));
    const noise = Math.sqrt(
      frames.reduce((sum, r) => sum + norm(sub(r.ag, gravity)) ** 2, 0) / frames.length,
    );
    this.gravity = norm(gravity);
    this.gyroBias =
      median(frames.map((r) => norm(r.gyro))) < 0.5
        ? [0, 1, 2].map((i) => median(frames.map((r) => r.gyro[i])))
        : [0, 0, 0];
    if (
      noise > 0.6 ||
      norm(this.gyroBias) > 8 ||
      this.gravity < 7 ||
      this.gravity > 12 ||
      gravity[2] / this.gravity < Math.cos(Math.PI / 12)
    )
      throw new Error(msg.imu.flat);
    const dt = clamp(median(frames.slice(1).map((r, i) => (r.t - frames[i].t) / 1000)), 0.004, 0.05);
    this.vqf = new BasicVQF(dt, 3);
    for (let i = 0; i < frames.length; i++)
      this.q = this.vqf.update(
        scale(sub(frames[i].gyro, this.gyroBias), Math.PI / 180),
        frames[i].ag,
        i ? (frames[i].t - frames[i - 1].t) / 1000 : dt,
      );
    this.time = frames.at(-1).t;
    this.window = new Float64Array(1024 * 4);
    this.sum = [0, 0, 0];
    this.head = this.count = this.energy = 0;
    this.stillSince = this.gyroQuietSince = null;
    this.acceleration = sub(rotate(this.q, frames.at(-1).ag), [0, 0, this.gravity]);
    this.end();
  }
  begin(time) {
    this.position.fill(0);
    this.axes = [kalman(), kalman(), kalman()];
    this.integrationTime = time;
    this.head = this.count = this.energy = 0;
    this.sum.fill(0);
    this.stillSince = null;
    this.enabled = true;
  }
  end() {
    this.enabled = false;
    this.position = [0, 0, 0];
    this.axes = null;
  }
  sample(frame) {
    const dt = (frame.t - this.time) / 1000;
    if (dt <= 0) return;
    if (dt > 0.12) throw new Error(msg.imu.interrupted);
    this.time = frame.t;
    this.q = this.vqf.update(scale(sub(frame.gyro, this.gyroBias), Math.PI / 180), frame.ag, dt);
    const acceleration = sub(rotate(this.q, frame.ag), [0, 0, this.gravity]);
    while (this.count && (frame.t - this.window[this.head * 4] > 450 || this.count === 1024)) {
      const offset = this.head * 4;
      for (let i = 0; i < 3; i++) {
        const value = this.window[offset + i + 1];
        this.sum[i] -= value;
        this.energy -= value * value;
      }
      this.head = (this.head + 1) % 1024;
      this.count--;
    }
    const offset = ((this.head + this.count) % 1024) * 4;
    this.window[offset] = frame.t;
    for (let i = 0; i < 3; i++) {
      this.window[offset + i + 1] = acceleration[i];
      this.sum[i] += acceleration[i];
      this.energy += acceleration[i] ** 2;
    }
    this.count++;
    const average = scale(this.sum, 1 / this.count),
      rms = Math.sqrt(Math.max(0, this.energy) / this.count);
    const quiet = this.count >= 8 && norm(average) < 0.22 && rms < 0.45;
    if (quiet) this.stillSince ??= frame.t;
    else this.stillSince = null;
    const still = this.stillSince !== null && frame.t - this.stillSince >= 450;
    if (quiet && norm(sub(frame.gyro, this.gyroBias)) < 0.25) this.gyroQuietSince ??= frame.t;
    else this.gyroQuietSince = null;
    if (this.gyroQuietSince !== null && frame.t - this.gyroQuietSince > 700) {
      const mix = 1 - Math.exp(-dt / 20);
      this.gyroBias = add(scale(this.gyroBias, 1 - mix), scale(frame.gyro, mix));
    }
    if (this.enabled) {
      const integrationDt = (frame.t - this.integrationTime) / 1000;
      if (integrationDt > 0) {
        for (let i = 0; i < 3; i++) {
          const previous = this.axes[i].velocity;
          step(this.axes[i], (this.acceleration[i] + acceleration[i]) / 2, integrationDt, still ? 1 : 0);
          this.position[i] += ((previous + this.axes[i].velocity) * integrationDt) / 2;
        }
        this.integrationTime = frame.t;
      }
    }
    this.acceleration = acceleration;
  }
}
