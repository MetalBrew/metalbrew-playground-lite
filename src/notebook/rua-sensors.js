import { jawGeometry } from '../simulation/robot.js';
import { frameBuffers } from './frame-buffers.js';

// One in-flight frame per camera. Keep decoding and template matching off the control worker.
export function sampleSensor(spec, transport, emit) {
  const tracking = spec.kind === 'track';
  let last, timer, closed, worker;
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
        for (const name of spec.names) {
          const row = transport.joint(name);
          joints[name] = transport.environment === 'real' ? [row[0]] : row;
        }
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
        const width = Number.isFinite(drive)
          ? 0.105 - 2 * jawGeometry(Math.max(0, Math.min(2.5290127834954, drive))).travel
          : null;
        next({ time, width_m: width, effort: Number.isFinite(effort) ? effort : null });
      } else {
        const frame = await transport.trackFrame(spec.cam, last);
        if (closed) return;
        if (!frame) throw Error('Camera unavailable');
        last = frame.sequence;
        if (!worker) {
          worker = new Worker(new URL('../vision/roi-worker.js', import.meta.url), { type: 'module' });
          worker.onmessage = ({ data }) => next(data.error ? { error: data.error } : data.value);
          worker.onerror = (e) => {
            worker.terminate();
            worker = null;
            if (!closed) emit({ error: e.message || 'Tracker failed' });
          };
        }
        worker.postMessage({ frame, box: spec.box, threshold: spec.threshold }, frameBuffers(frame));
      }
    } catch (error) {
      next({ error: error.message });
    }
  }
  void sample();
  return () => {
    closed = true;
    clearTimeout(timer);
    worker?.terminate();
  };
}
