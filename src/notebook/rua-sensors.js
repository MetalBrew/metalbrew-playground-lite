import { wallTime } from '../create/rua/clock.js';
import { jawGeometry } from '../simulation/robot.js';
import { roiTracker } from '../vision/roi-tracker.js';

function gripSample({ time, drive, effort }) {
  const width = Number.isFinite(drive)
    ? 0.105 - 2 * jawGeometry(Math.max(0, Math.min(2.5290127834954, drive))).travel
    : null;
  return { time, width_m: width, effort: Number.isFinite(effort) ? effort : null };
}

export function sampleSensor(spec, transport, emit) {
  const tracking = spec.kind === 'track';
  let last, timer, closed, track;
  function next(value) {
    if (closed) return;
    if (value) emit(value);
    timer = setTimeout(sample, tracking ? 160 : 40);
  }
  async function sample() {
    try {
      if (spec.kind === 'joints') {
        const time = transport.sampleTime;
        if (time === last) return next();
        const joints = {};
        for (const name of spec.names) joints[name] = transport.joint(name);
        last = time;
        next({ time, joints });
      } else if (spec.kind === 'hand') {
        const point = transport.handSample(spec.side);
        if (point.time === last) return next();
        last = point.time;
        next(point);
      } else if (!tracking) {
        const { time, drive, effort } = transport.jawSample(spec.side);
        if (time === last) return next();
        last = time;
        next(gripSample({ time, drive, effort }));
      } else {
        const frame = await transport.trackFrame(spec.cam);
        if (closed) return;
        if (!frame) throw Error('Camera unavailable');
        track ??= roiTracker(spec.box, spec.threshold);
        next(await track(frame));
      }
    } catch (error) {
      next({ error: error.message });
    }
  }
  void sample();
  return () => {
    closed = true;
    clearTimeout(timer);
  };
}

// SIM samples run on physics ticks. REAL reads both sides on the same local clock.
export function recordEffectors(tools, transport, emit, ticks) {
  let due, timer, last;
  function tick(time) {
    due ??= time;
    if (time + 1e-8 < due) return;
    due += (1 + Math.floor((time + 1e-8 - due) * 30)) / 30;
    const row = { time };
    try {
      const stamp = transport.sampleTime;
      if (stamp != null && stamp === last) return;
      last = stamp;
    } catch (error) {
      return emit({ time, error: error.message });
    }
    for (const [side, tool] of Object.entries(tools)) {
      try {
        if (tool === 'wuji_hand2') {
          const { angles, effort, target, tips } = transport.handSample(side);
          row[side] = { angles, effort, target, tips };
        } else {
          const { width_m, effort } = gripSample(transport.jawSample(side));
          row[side] = { width_m, effort };
        }
      } catch (error) {
        row[side] = { error: error.message };
      }
    }
    emit(row);
  }
  if (ticks) {
    ticks.add(tick);
    return () => ticks.delete(tick);
  }
  function poll() {
    tick(wallTime());
    timer = setTimeout(poll, Math.max(1, (due - wallTime()) * 1000));
  }
  poll();
  return () => clearTimeout(timer);
}
