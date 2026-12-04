import React, { useEffect, useRef } from "react";

export function QuickShade({
  available,
  running,
  open,
  onOpenChange,
  children,
}) {
  const trigger = useRef(null);
  const closer = useRef(null);
  const gesture = useRef(null);
  const skipClick = useRef(false);
  const wasOpen = useRef(false);

  useEffect(() => {
    const target = open
      ? closer.current
      : wasOpen.current && available
        ? trigger.current
        : null;
    wasOpen.current = open;
    if (!target) return;
    const frame = requestAnimationFrame(() =>
      target.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
  }, [available, open]);

  useEffect(() => {
    if (!open) return;
    const escape = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onOpenChange(false);
    };
    document.addEventListener("keydown", escape, true);
    return () => document.removeEventListener("keydown", escape, true);
  }, [open, onOpenChange]);

  function down(event) {
    if (!event.isPrimary || event.button !== 0) return;
    skipClick.current = false;
    const button = event.currentTarget;
    const device = button.closest(".device");
    gesture.current = {
      id: event.pointerId,
      button,
      device,
      x: event.clientX,
      y: event.clientY,
      scale: device.getBoundingClientRect().width / device.offsetWidth,
      moved: false,
    };
    button.setPointerCapture(event.pointerId);
  }

  function move(event, startingOpen) {
    const drag = gesture.current;
    if (!drag || drag.id !== event.pointerId) return;
    const delta = (event.clientY - drag.y) / drag.scale;
    if (!drag.moved) {
      if (Math.abs(delta) < 6) return;
      drag.moved = true;
      skipClick.current = true;
      drag.device.classList.add("shade-dragging");
    }
    const progress = Math.min(
      1,
      Math.max(0, Number(startingOpen) + delta / 205),
    );
    drag.device.style.setProperty("--shade-drag", progress);
  }

  function end(event, startingOpen) {
    const drag = gesture.current;
    if (!drag || drag.id !== event.pointerId) return;
    gesture.current = null;
    drag.device.classList.remove("shade-dragging");
    drag.device.style.removeProperty("--shade-drag");
    if (!drag.moved || event.type !== "pointerup") return;
    const delta = (event.clientY - drag.y) / drag.scale;
    const vertical =
      Math.abs(event.clientY - drag.y) > Math.abs(event.clientX - drag.x);
    if (vertical && (startingOpen ? delta < -29 : delta > 29))
      onOpenChange(!startingOpen);
  }

  function handle(startingOpen, ref) {
    return {
      ref,
      onPointerDown: down,
      onPointerMove: (event) => move(event, startingOpen),
      onPointerUp: (event) => end(event, startingOpen),
      onPointerCancel: (event) => end(event, startingOpen),
      onLostPointerCapture: (event) => end(event, startingOpen),
      onClick: (event) => {
        if (!skipClick.current || event.detail === 0)
          onOpenChange(!startingOpen);
        skipClick.current = false;
      },
    };
  }

  return (
    <>
      <button
        {...handle(false, trigger)}
        className="quick-trigger"
        aria-label="打开下拉栏"
        aria-controls="quick-pane"
        aria-expanded={open}
        data-available={available}
        data-running={running}
        inert={!available || open ? "" : undefined}
      >
        <span className="grab-bar" />
        <span className="grab-led" />
      </button>
      <button
        className="quick-backdrop"
        aria-label="关闭下拉栏"
        tabIndex={-1}
        inert={!open ? "" : undefined}
        onClick={() => onOpenChange(false)}
      />
      <section
        className="quick-pane"
        id="quick-pane"
        role="dialog"
        aria-label="下拉栏"
        aria-modal={open || undefined}
        inert={!open ? "" : undefined}
      >
        {children}
        <button
          {...handle(true, closer)}
          className="quick-close"
          aria-label="收起下拉栏"
        >
          <span className="grab-bar" />
        </button>
      </section>
    </>
  );
}
