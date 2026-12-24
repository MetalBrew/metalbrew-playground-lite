import { advancePoseTransition, createPoseTransition } from '../simulation/pose-transition.js';

export function createMotionSession({ connection, joints, home, change }) {
  const initial = Array.from(home),
    positions = initial.slice(),
    preview = initial.slice();
  let source,
    sequence = 0,
    real = false,
    requested = true,
    transition,
    previousTime;
  const tracking = () => !!source && real && !transition;

  function send(playing, sampledAt = performance.now(), target = positions) {
    connection.command({ sequence: ++sequence, sampled_ms: sampledAt, joints, positions: target, playing });
    if (positions !== target) for (let i = 0; i < positions.length; i++) positions[i] = target[i];
  }
  function finish() {
    transition = null;
    real = requested;
    source?.activate(real);
    change();
  }
  function tick() {
    if (transition) {
      const now = performance.now();
      const done = advancePoseTransition(transition, Math.min(0.04, (now - previousTime) / 1000), preview);
      previousTime = now;
      send(real && !done, now, real ? preview : positions);
      source?.preview(preview);
      if (done) finish();
    } else if (tracking()) {
      const frame = source.sample();
      send(frame.playing, frame.sampledAt, frame.positions);
    } else send(false);
  }
  function returnHome(next) {
    requested = next;
    const from = real ? positions : (source?.current() ?? initial);
    transition = createPoseTransition(from, initial, joints);
    previousTime = performance.now();
    source?.pause();
    if (!transition) {
      send(false);
      finish();
    } else change();
  }
  const timer = setInterval(tick, 10);
  return {
    get real() {
      return real;
    },
    get returning() {
      return !!transition;
    },
    get tracking() {
      return tracking();
    },
    attach(scene) {
      source = scene;
      if (transition) {
        source.pause();
        change();
      } else returnHome(requested);
    },
    detach() {
      source = null;
      requested = false;
      if (!transition) returnHome(false);
    },
    switchMode(next) {
      if (source && !transition && next !== real) returnHome(next);
    },
    reset() {
      if (source && !transition) returnHome(real);
    },
    dispose() {
      clearInterval(timer);
      source = null;
    },
  };
}
