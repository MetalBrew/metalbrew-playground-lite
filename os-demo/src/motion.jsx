import React, { useLayoutEffect, useRef } from "react";

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function TouchSurface({
  axis = "y",
  step = 0,
  memory,
  children,
  className = "",
  label,
}) {
  const viewport = useRef(null);
  const track = useRef(null);
  const indicator = useRef(null);
  const state = useRef({
    position: memory?.current ?? 0,
    max: 0,
    frame: 0,
    gesture: null,
    suppress: false,
  });
  const horizontal = axis === "x";

  function paint(position) {
    state.current.position = position;
    track.current.style.transform = horizontal
      ? `translate3d(${-position}px,0,0)`
      : `translate3d(0,${-position}px,0)`;
    const ratio = state.current.max
      ? clamp(position / state.current.max, 0, 1)
      : 0;
    indicator.current.style.setProperty("--travel", ratio);
    if (horizontal) {
      const remaining = state.current.max - position;
      viewport.current.style.setProperty(
        "--carousel-edge",
        Math.max(0.08, 1 - Math.max(0, remaining) / step),
      );
      [...track.current.children].forEach((card, i) => {
        const distance = clamp((i * step - position) / step, -2, 2);
        card.style.setProperty("--depth", distance);
      });
    }
  }

  function measure() {
    const outer = viewport.current;
    const inner = track.current;
    const size = horizontal ? outer.clientWidth : outer.clientHeight;
    const extent = horizontal ? inner.offsetWidth : inner.scrollHeight;
    state.current.max = Math.max(extent - size, 0);
    indicator.current.hidden = state.current.max < 2;
    if (!horizontal)
      indicator.current.style.setProperty(
        "--thumb",
        `${Math.max(30, (size * size) / Math.max(size, extent))}px`,
      );
    if (!state.current.gesture && !state.current.frame)
      paint(clamp(state.current.position, 0, state.current.max));
  }

  useLayoutEffect(() => {
    const observer = new ResizeObserver(measure);
    observer.observe(viewport.current);
    observer.observe(track.current);
    measure();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(state.current.frame);
    };
  }, []);

  function spring(target, speed = 0) {
    const s = state.current;
    cancelAnimationFrame(s.frame);
    if (memory) memory.current = target;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      s.frame = 0;
      paint(target);
      return;
    }
    let velocity = clamp(speed * 800, -1600, 1600);
    let last = performance.now();
    const tick = (now) => {
      const dt = clamp((now - last) / 1000, 0.002, 0.026);
      last = now;
      velocity += ((target - s.position) * 260 - velocity * 29) * dt;
      paint(s.position + velocity * dt);
      if (Math.abs(target - s.position) < 0.22 && Math.abs(velocity) < 5) {
        paint(target);
        s.frame = 0;
      } else s.frame = requestAnimationFrame(tick);
    };
    s.frame = requestAnimationFrame(tick);
  }

  function point(event) {
    const scale =
      viewport.current.getBoundingClientRect().width /
      viewport.current.offsetWidth;
    return horizontal
      ? [event.clientX / scale, event.clientY / scale]
      : [event.clientY / scale, event.clientX / scale];
  }

  function down(event) {
    if (
      !event.isPrimary ||
      event.button !== 0 ||
      event.target.closest("input, select, textarea")
    )
      return;
    const s = state.current;
    cancelAnimationFrame(s.frame);
    s.frame = 0;
    s.suppress = false;
    const [along, across] = point(event);
    s.gesture = {
      id: event.pointerId,
      along,
      across,
      initial: s.position,
      last: along,
      at: event.timeStamp,
      speed: 0,
      moved: false,
    };
  }

  function move(event) {
    const s = state.current;
    const g = s.gesture;
    if (!g || g.id !== event.pointerId) return;
    const [along, across] = point(event);
    const delta = g.along - along;
    if (
      !g.moved &&
      Math.abs(delta) > 7 &&
      Math.abs(delta) > Math.abs(across - g.across)
    ) {
      g.moved = true;
      s.suppress = true;
      viewport.current.setPointerCapture(event.pointerId);
    }
    if (!g.moved) return;
    event.preventDefault();
    const instant = (g.last - along) / Math.max(event.timeStamp - g.at, 8);
    g.speed = clamp(g.speed * 0.6 + instant * 0.4, -3, 3);
    g.at = event.timeStamp;
    g.last = along;
    const candidate = g.initial + delta;
    const edge = clamp(candidate, 0, s.max);
    const excess = candidate - edge;
    paint(edge + (excess * 0.38) / (1 + Math.abs(excess) / 170));
  }

  function end(event) {
    const s = state.current;
    const g = s.gesture;
    if (!g || g.id !== event.pointerId) return;
    s.gesture = null;
    const speed =
      g.moved && event.type !== "pointercancel" && event.timeStamp - g.at < 100
        ? g.speed
        : 0;
    let target = clamp(s.position + speed * (horizontal ? 185 : 128), 0, s.max);
    if (horizontal) {
      const snap = Math.round(target / step) * step;
      target =
        Math.abs(s.max - target) < Math.abs(snap - target)
          ? s.max
          : clamp(snap, 0, s.max);
    }
    if (g.moved || Math.abs(target - s.position) > 1) spring(target, speed);
  }

  function keys(event) {
    if (event.target.closest("input, select, textarea")) return;
    const forward = horizontal ? "ArrowRight" : "ArrowDown";
    const backward = horizontal ? "ArrowLeft" : "ArrowUp";
    if (![forward, backward, "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const s = state.current;
    const delta = horizontal ? step : 80;
    const position = memory?.current ?? s.position;
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? s.max
          : position + (event.key === forward ? delta : -delta);
    spring(clamp(next, 0, s.max));
  }

  return (
    <div
      className={`touch-surface ${horizontal ? "horizontal" : "vertical"} ${className}`}
      ref={viewport}
      role="region"
      aria-label={label}
      tabIndex={0}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onPointerLeave={(event) => {
        if (!state.current.gesture?.moved) end(event);
      }}
      onKeyDown={keys}
      onClickCapture={(event) => {
        if (state.current.suppress && event.detail !== 0) {
          event.preventDefault();
          event.stopPropagation();
          state.current.suppress = false;
        }
      }}
    >
      <div className="touch-track" ref={track}>
        {children}
      </div>
      <div className="scroll-rail" ref={indicator} aria-hidden="true">
        <i />
      </div>
    </div>
  );
}
