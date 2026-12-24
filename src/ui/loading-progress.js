import { motion } from './lite-motion.js';

const rolls = new WeakMap();
const columns = [100, 10, 1];

const overshoot = 0.24;
const settleSpeed = 0.004;
const openingTime = 100;
const recoilTime = 115;

const clamp = (t) => Math.max(0, Math.min(1, t));
const ease = (t) => t ** 3 * (10 - t * (15 - 6 * t));

function blendedRamp(elapsed, duration) {
  const t = clamp(elapsed / duration);
  return duration * t ** 3 * (1 - t / 2) + Math.max(0, elapsed - duration);
}

function wheelWidth(elapsed) {
  if (elapsed < openingTime) return 1.14 * ease(elapsed / openingTime);
  return 1 + 0.14 * (1 - ease(clamp((elapsed - openingTime) / recoilTime)));
}

// Rebound is visual only. The measured percentage never overshoots or rolls back.
function rebound(age, smoothing) {
  const turn = overshoot / settleSpeed;
  const ramp = (t) => blendedRamp(t, smoothing);
  return settleSpeed * (ramp(age) - 2 * ramp(age - turn) + ramp(age - 2 * turn));
}

export function loadingProgressMarkup(label) {
  const wheels = columns
    .map(
      (place) =>
        `<span class="loading-progress-wheel${place === 1 ? '' : ' leading'}"><span class="loading-progress-strip"><span></span><span>${place === 1 ? '0' : ''}</span><span>1</span></span></span>`,
    )
    .join('');
  return `<div class="loading-progress" role="progressbar" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span class="loading-progress-numbers" aria-hidden="true">${wheels}</span><span aria-hidden="true">%</span></div>`;
}

export function loadingProgress(bar) {
  if (!rolls.has(bar)) rolls.set(bar, new ProgressRoll(bar));
  return rolls.get(bar);
}

class ProgressRoll {
  constructor(bar) {
    this.bar = bar;
    this.wheels = [...bar.firstElementChild.children].map((element, index) => ({
      place: columns[index],
      smoothing: [130, 110, 65][index],
      element,
      strip: element.firstElementChild,
    }));
    this.reset();
  }

  reset(value = 0) {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.onSettled = null;
    this.target = this.value = value;
    this.render(0, true);
  }

  set(value) {
    const next = Math.min(100, Math.floor(value));
    if (next <= this.target) return;
    if (motion.reduced()) return this.reset(next);
    this.target = next;
    if (!this.frame) {
      this.time = performance.now();
      this.frame = requestAnimationFrame(this.tick);
    }
  }

  finish(onSettled) {
    this.set(100);
    if (!this.frame) onSettled();
    else this.onSettled = onSettled;
  }

  tick = (time) => {
    const dt = Math.max(0, Math.min(40, time - this.time));
    this.time = time;
    const gap = this.target - this.value;
    const advance = Math.max(dt / 42, gap * (1 - Math.exp(-dt / 135)));
    const snap = motion.reduced() || !this.bar.isConnected;
    this.value = snap ? this.target : Math.min(this.target, this.value + advance);
    const moving = this.render(dt, snap);
    if (this.value < this.target || moving) {
      this.frame = requestAnimationFrame(this.tick);
      return;
    }
    this.frame = 0;
    const done = this.onSettled;
    this.onSettled = null;
    if (this.bar.isConnected) done?.();
  };

  render(dt, snap) {
    let moving = false;
    const whole = Math.floor(this.value);
    this.bar.setAttribute('aria-valuenow', String(whole));
    for (const wheel of this.wheels) {
      const { place, element, strip, smoothing } = wheel;
      const level = Math.floor(whole / place);
      // Higher digits only turn while the units wheel crosses a carry.
      const offset = (whole + 1) % place === 0 ? this.value - whole : 0;
      const position = level + offset;
      if (snap) {
        wheel.opening = wheel.bounce = null;
        element.style.inlineSize = place === 1 || level ? '1ch' : '0';
      } else {
        if (place > 1 && !wheel.position && position) wheel.opening = 0;
        if (offset) wheel.bounce = null;
        else if (position !== wheel.position && (place > 1 || this.value === this.target)) wheel.bounce = 0;
      }
      if (wheel.opening != null) {
        wheel.opening += dt;
        element.style.inlineSize = wheelWidth(wheel.opening) + 'ch';
        if (wheel.opening >= openingTime + recoilTime) wheel.opening = null;
        else moving = true;
      }
      if (level !== wheel.level) {
        wheel.level = level;
        for (let i = 0; i < 3; i++) {
          const digit = level + i - 1;
          strip.children[i].textContent =
            digit >= (place === 1 ? 0 : 1) && digit <= 100 / place ? digit % 10 : '';
        }
      }
      let visual = position;
      if (wheel.bounce != null) {
        wheel.bounce += dt;
        if (wheel.bounce >= (2 * overshoot) / settleSpeed + smoothing) wheel.bounce = null;
        else {
          visual += rebound(wheel.bounce, smoothing);
          moving = true;
        }
      }
      const speed = Math.abs(visual - wheel.visual) / Math.max(1, dt);
      const blur =
        snap || (wheel.bounce === null && position === wheel.position)
          ? 0
          : 3.6 * (1 - Math.exp(-58 * speed));
      strip.style.transform = `translate3d(0, ${((level - visual - 1) * 100) / 3}%, 0)`;
      strip.style.filter = blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : '';
      wheel.visual = visual;
      wheel.position = position;
    }
    return moving;
  }
}
