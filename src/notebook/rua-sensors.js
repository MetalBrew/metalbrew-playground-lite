import { jawGeometry } from '../simulation/robot.js';
import { roiTracker } from '../vision/roi-tracker.js';

function gripSample({ time, drive, effort }) {
  const width = Number.isFinite(drive)
    ? 0.105 - 2 * jawGeometry(Math.max(0, Math.min(2.5290127834954, drive))).travel
    : null;
  return { time, width_m: width, effort: Number.isFinite(effort) ? effort : null };
}

export function sampleSensor(spec, transport, emit) {
  if (spec.kind === 'record') return record(spec, transport, emit);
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

function record({ cam, side }, transport, emit) {
  let timer, closed, busy, sequence, lastJaw;
  const started = performance.now();
  let due = started;
  async function capture(at) {
    busy = true;
    try {
      const frame = await transport.trackFrame(cam, true);
      if (closed || !frame) return;
      const stamp = frame.sequence ?? frame.time;
      if (stamp != null && stamp === sequence) return;
      sequence = stamp;
      if (!frame.jpeg?.byteLength) throw Error('Invalid recording frame');
      emit({ at, jpeg: frame.jpeg, time: frame.time, sequence: frame.sequence });
    } catch (error) {
      if (!closed) emit({ error: error.message });
    } finally {
      busy = false;
    }
  }
  function tick() {
    const t = performance.now();
    if (closed || t - started >= 60000) return;
    const at = performance.timeOrigin + t;
    try {
      const jaw = transport.jawSample(side);
      if (jaw.time == null || jaw.time !== lastJaw) {
        lastJaw = jaw.time;
        emit({ at, ...gripSample(jaw), tcp_m: transport.gripPosition(side) });
      }
    } catch (error) {
      emit({ error: error.message });
    }
    if (!busy) void capture(at);
    do due += 1000 / 30;
    while (due <= performance.now());
    timer = setTimeout(tick, Math.max(0, due - performance.now()));
  }
  tick();
  return () => {
    closed = true;
    clearTimeout(timer);
  };
}
