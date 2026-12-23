import { advancePoseTransition, createPoseTransition } from '../simulation/pose-transition.js';

export function createMotionSession({ connection, joints, home, change }) {
  const initial = Array.from(home), positions = initial.slice(), preview = initial.slice();
  let source, sequence = 0, lastSample = 0, streaming = false;
  let real = false, requested = true, transition, previousTime, lastPreview, previewing;
  const tracking = () => !!source && real && !transition;

  function send(playing, sampledAt = performance.now(), target = positions) {
    const sampled_ms = Math.max(lastSample, sampledAt);
    if (!connection.command({ sequence: sequence + 1, sampled_ms, joints, positions: target, playing })) return false;
    sequence++;
    lastSample = sampled_ms;
    if (positions !== target) for (let i = 0; i < positions.length; i++) positions[i] = target[i];
    return true;
  }
  function track(frame) {
    if (send(frame.playing, frame.sampledAt, frame.positions)) streaming = true;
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
      const elapsed = transition.elapsed;
      const done = advancePoseTransition(transition, Math.min(.04, (now - previousTime) / 1000), preview);
      previousTime = now;
      if (!send(real && !done, now, real ? preview : positions)) {
        transition.elapsed = elapsed;
        return;
      }
      if (previewing && (done || now - lastPreview >= 30)) {
        source.preview(preview);
        lastPreview = now;
      }
      if (done) finish();
      return;
    }
    if (tracking()) {
      if (!source.sample && streaming) return;
      const frame = source.sample?.();
      if (frame) return track(frame);
    }
    send(false);
  }
  function returnHome(next) {
    requested = next;
    streaming = false;
    previewing = !!source;
    const from = real ? positions : source?.current() ?? initial;
    transition = createPoseTransition(from, initial, joints);
    previousTime = lastPreview = performance.now();
    source?.pause();
    if (!transition) {
      send(false);
      finish();
    } else change();
  }
  const timer = setInterval(tick, 10);
  return {
    get real() { return real; },
    get returning() { return !!transition; },
    get tracking() { return tracking(); },
    attach(scene) {
      source = scene;
      if (transition) { source.pause(); change(); }
      else returnHome(requested);
    },
    send(frame) {
      if (tracking()) track(frame);
    },
    detach() {
      source = null;
      previewing = false;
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
