import { motion } from './lite-motion.js';

const rolls = new WeakMap();
const columns = [
  { place: 100, speed: 0.006, smoothing: 130 },
  { place: 10, speed: 0.009, smoothing: 110 },
  { place: 1, speed: 0.020, smoothing: 65 },
];
const onesBacklog = 20;
const finalBacklog = 12;
const catchUpTime = 700;
const finalTravelTime = 260;
const hundredsTravelTime = 80;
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

class DigitTrack {
  constructor(speed, smoothing) {
    this.speed = speed;
    this.smoothing = smoothing;
    this.segments = [];
    this.reset(0);
  }

  get moving() { return this.segments.length > 0; }

  reset(value) {
    this.origin = this.target = this.position = value;
    this.segments.length = 0;
  }

  advance(target, now, { backlog = Infinity, rollover } = {}) {
    if (target === this.target) return;
    while (this.segments.at(-1)?.start >= now) this.segments.pop();
    const last = this.segments.at(-1);
    if (last && last.end > now) {
      last.to -= (last.end - now) * last.speed;
      last.end = now;
    }
    const from = last?.to ?? this.origin;
    // Skip whole revolutions while preserving the digit at the destination.
    const cycles = Math.max(0, Math.ceil((target - from - backlog) / 10));
    this.target = target - cycles * 10;
    const distance = this.target - from;
    const travelTime = rollover === undefined
      ? Math.min(catchUpTime, distance / this.speed)
      : rollover - now - this.smoothing / 2;
    const end = distance > 0 ? this.append(now, from, this.target, distance / travelTime) : now;
    const turn = this.append(end, this.target, this.target + overshoot, settleSpeed);
    this.append(turn, this.target + overshoot, this.target, -settleSpeed);
  }

  append(start, from, to, speed) {
    const end = start + (to - from) / speed;
    this.segments.push({ start, end, to, speed });
    return end;
  }

  sample(time) {
    while (this.segments[0]?.end <= time - this.smoothing) this.origin = this.segments.shift().to;
    let position = this.origin;
    for (const { start, end, speed } of this.segments) {
      if (time <= start) break;
      position += speed * (blendedRamp(time - start, this.smoothing) - blendedRamp(time - end, this.smoothing));
    }
    return position;
  }
}

export function loadingProgressMarkup(label) {
  const wheels = columns.map(({ place }) => `<span class="loading-progress-wheel${place === 1 ? '' : ' leading'}"><span class="loading-progress-strip"><span></span><span>${place === 1 ? '0' : ''}</span><span>1</span></span></span>`).join('');
  return `<div class="loading-progress" role="progressbar" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span class="loading-progress-numbers" aria-hidden="true">${wheels}</span><span aria-hidden="true">%</span></div>`;
}

export function loadingProgress(bar) {
  if (!rolls.has(bar)) rolls.set(bar, new ProgressRoll(bar));
  return rolls.get(bar);
}

class ProgressRoll {
  constructor(bar) {
    this.bar = bar;
    this.wheels = [...bar.firstElementChild.children].map((element, index) => {
      const { place, speed, smoothing } = columns[index];
      const strip = element.firstElementChild;
      return { place, element, strip, rows: [...strip.children], track: new DigitTrack(speed, smoothing), level: -1, opening: null, visible: place === 1 };
    });
    [this.hundreds, this.tens, this.ones] = this.wheels.map((wheel) => wheel.track);
    this.target = this.frame = this.time = 0;
  }

  get settled() {
    return this.wheels.every(({ track, opening }) => !track.moving && opening === null);
  }

  reset(value = 0) {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.onSettled = null;
    this.target = value;
    this.bar.setAttribute('aria-valuenow', String(value));
    for (const wheel of this.wheels) {
      wheel.track.reset(Math.floor(value / wheel.place));
      wheel.visible = wheel.track.target > 0 || wheel.place === 1;
      wheel.opening = null;
      wheel.element.style.inlineSize = wheel.visible ? '1ch' : '0';
    }
    this.render(performance.now(), true);
  }

  set(value) {
    const next = Math.min(100, Math.floor(value));
    if (next <= this.target) return;
    if (motion.reduced()) {
      this.reset(next);
      return;
    }
    const now = performance.now();
    const completing = next === 100;
    // Align the last rollover after accounting for each wheel's smoothing.
    const rollover = completing ? now + finalTravelTime : undefined;
    this.ones.advance(this.ones.target + next - this.target, now, {
      backlog: completing ? finalBacklog : onesBacklog, rollover,
    });
    this.tens.advance(Math.floor(next / 10), now, { rollover });
    if (completing) {
      const start = rollover - hundredsTravelTime - this.hundreds.smoothing / 2;
      this.hundreds.advance(1, start, { rollover });
    }
    this.target = next;
    this.bar.setAttribute('aria-valuenow', String(next));
    if (!this.frame) this.frame = requestAnimationFrame(this.tick);
  }

  finish(onSettled) {
    this.set(100);
    if (this.settled) onSettled();
    else this.onSettled = onSettled;
  }

  tick = (time) => {
    if (!this.bar.isConnected || motion.reduced()) {
      const onSettled = this.onSettled;
      this.reset(this.target);
      if (this.bar.isConnected) onSettled?.();
      return;
    }
    this.render(time);
    if (!this.settled) {
      this.frame = requestAnimationFrame(this.tick);
      return;
    }
    this.frame = 0;
    const onSettled = this.onSettled;
    this.onSettled = null;
    onSettled?.();
  };

  render(time, snap = false) {
    const elapsed = Math.max(1, time - this.time);
    for (const wheel of this.wheels) {
      const { place, element, strip, rows, track } = wheel;
      const starts = track.segments[0]?.start;
      if (!wheel.visible && track.target > 0 && time >= starts) {
        wheel.visible = true;
        wheel.opening = starts;
      }
      if (!wheel.visible) continue;
      if (wheel.opening !== null) {
        const age = time - wheel.opening;
        element.style.inlineSize = `${wheelWidth(age)}ch`;
        if (age >= openingTime + recoilTime) wheel.opening = null;
      }
      const position = track.sample(time);
      if (!snap && position === track.position && !strip.style.filter) continue;
      const level = Math.max(0, Math.floor(position));
      if (level !== wheel.level) {
        rows.forEach((row, i) => {
          const index = level + i - 1;
          const visible = index >= (place === 1 ? 0 : 1) && index <= 100 / place;
          row.textContent = visible ? index % 10 : '';
        });
        wheel.level = level;
      }
      const speed = Math.abs(position - track.position) / elapsed;
      const blur = snap || !track.moving ? 0 : 3.6 * (1 - Math.exp(-58 * speed));
      strip.style.transform = `translate3d(0, ${(level - position - 1) * 100 / 3}%, 0)`;
      strip.style.filter = blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : '';
      track.position = position;
    }
    this.time = time;
  }
}
