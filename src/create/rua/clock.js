// One origin per harness, in seconds. SIM snapshots stop advancing while paused.
export const seconds = (value) => Math.round(value * 1000) / 1000;
export const wallTime = () => (performance.timeOrigin + performance.now()) / 1000;

export function sessionClock(live, binding) {
  const real = binding.backend === 'real';
  const read = real
    ? wallTime
    : () => live.cameraNodes?.simulationTime ?? live.status?.().simulation?.time ?? 0;
  const origin = read();
  let anchor,
    latest = 0;
  function at(time) {
    if (!Number.isFinite(time)) return latest;
    const t = seconds(time - origin);
    latest = Math.max(latest, t);
    return t;
  }
  function now() {
    at(read());
    return latest;
  }
  function stamp(packet) {
    if (packet.error) return;
    if (packet.frame) {
      const frame = JSON.parse(packet.frame);
      frame.time = frame.time == null ? now() : at(frame.time);
      packet.frame = JSON.stringify(frame);
    } else packet.time = packet.time == null ? now() : at(packet.time);
  }
  return {
    real,
    now,
    at,
    frames(reply) {
      if (reply?.views) Object.values(reply.views).forEach(stamp);
      else if (reply?.frame) stamp(reply);
      return reply;
    },
    result() {
      anchor = now();
      return anchor;
    },
    get anchor() {
      return anchor;
    },
  };
}
