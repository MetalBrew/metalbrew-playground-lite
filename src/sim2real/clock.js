export function nextDeadline(deadline, period, now) {
  return deadline + Math.max(1, Math.floor((now - deadline) / period) + 1) * period;
}

export function motionClock(step) {
  let timer, deadline;
  function tick() {
    const now = performance.now();
    deadline = nextDeadline(deadline, 10, now);
    timer = step(now) && timer !== undefined ? setTimeout(tick, deadline - performance.now()) : undefined;
  }
  return (running) => {
    if (!running) {
      clearTimeout(timer);
      timer = undefined;
      return;
    }
    if (timer !== undefined) return;
    deadline = performance.now() + 10;
    timer = setTimeout(tick, 10);
  };
}
