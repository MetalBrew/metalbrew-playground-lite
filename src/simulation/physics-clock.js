export class PhysicsClock {
  constructor({
    timestep,
    step,
    afterSteps,
    error,
    budget = 6,
    interval = () => 0.008,
    catchUp = () => false,
    canStep = () => true,
  }) {
    Object.assign(this, { timestep, step, afterSteps, error, budget, interval, catchUp, canStep });
    this.active = false;
  }
  start() {
    if (this.active) return;
    this.active = true;
    this.previous = performance.now();
    this.remaining = 0;
    this.timer = setTimeout(() => this.tick(), 0);
  }
  stop() {
    this.active = false;
    clearTimeout(this.timer);
    this.remaining = 0;
  }
  tick() {
    if (!this.active) return;
    const now = performance.now(),
      dt = this.timestep();
    const elapsed = (now - this.previous) / 1000;
    this.previous = now;
    let steps = 0;
    try {
      const interval = this.interval();
      this.remaining = this.canStep() ? Math.min(this.remaining + elapsed, 2 * Math.max(interval, dt)) : 0;
      const batch = Math.max(1, Math.floor(interval / dt));
      const count = this.catchUp() && this.remaining >= interval + dt ? batch * 2 : batch;
      while (this.remaining + 1e-10 >= dt && steps < count && this.canStep()) {
        this.step();
        this.remaining = Math.max(0, this.remaining - dt);
        steps++;
        if (performance.now() - now >= this.budget) break;
      }
      if (steps) this.afterSteps?.(steps * dt);
    } catch (error) {
      this.stop();
      this.error(error);
      return;
    }
    if (this.active)
      this.timer = setTimeout(
        () => this.tick(),
        Math.max(0, (this.interval() - this.remaining) * 1000 - (performance.now() - now)),
      );
  }
}
