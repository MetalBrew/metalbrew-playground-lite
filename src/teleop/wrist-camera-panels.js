import { motion } from '../ui/lite-motion.js';
import { msg } from '../locales/index.js';
import Camera from '@icon-park/svg/es/icons/Camera';
import { icon, renderGlyph } from '../ui/lite-icons.js';
import { switchInput } from '../ui/toggle-field.js';

const sides = [
  ...[
    ['L', msg.common.left],
    ['R', msg.common.right],
  ].map(([label, side]) => ({ label, name: msg.wrist.camera(side), live: msg.wrist.live(side) })),
  { label: msg.wrist.headLabel, name: msg.wrist.head, live: msg.wrist.headLive },
];
const inset = 24,
  gap = 20,
  aspect = 3 / 2;
const hiddenFrame = { opacity: 0, scale: 0.9 };
const visibleFrame = { opacity: 1, scale: 1 };
const clamp = (value, max) => Math.min(Math.max(value, 0), Math.max(max, 0));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const translate = ({ x, y }) => `translate(${x}px, ${y}px)`;

export function createWristCameraPanels(root, left, right, redraw) {
  let preview;
  const area = document.createElement('aside');
  area.className = 'wrist-camera-area';
  area.setAttribute('aria-label', msg.wrist.feed);
  area.hidden = true;
  area.style.setProperty('--wrist-camera-inset', `${inset}px`);
  root.append(area);

  const grip = icon('dot', 7).repeat(10);
  const panels = sides.map(({ label, name }, side) => {
    const panel = document.createElement('figure'),
      shadow = document.createElement('div');
    panel.id = `wrist-camera-${side}`;
    panel.className = 'wrist-camera-window';
    shadow.className = 'wrist-camera-shadow';
    shadow.setAttribute('aria-hidden', 'true');
    panel.hidden = shadow.hidden = true;
    panel.innerHTML = `<figcaption aria-label="${name}">${label}</figcaption><span class="wrist-camera-grip" aria-hidden="true">${grip}</span>`;
    area.append(shadow, panel);
    return { side, panel, shadow, canvas: null, point: null, anchor: null, mount: null, enabled: false };
  });

  const cameraIcon = renderGlyph(Camera, 26, { strokeWidth: 3.5 });
  const animations = new Set();
  let ready = false,
    level = true,
    active = false,
    queued = false,
    arranging = false,
    disposed = false;
  let drag = null,
    bounds,
    space = null,
    revision = 0;
  let demoPanel, liveMounts, sceneControls;

  function measure() {
    const start = demoPanel ? 0 : left.offsetLeft + left.offsetWidth;
    const narrow = document.body.classList.contains('mobile-workspace');
    const playback = narrow && demoPanel && root.querySelector('.demo-playback:not([inert])');
    const split = document.body.classList.contains('split-workspace');
    const header = sceneControls?.closest('.cr-instruments') ?? root.querySelector('.mobile-catalog-open');
    const top = narrow ? (header?.getBoundingClientRect().bottom ?? 0) : Math.max(0, right.offsetTop - inset);
    const dock = demoPanel?.parentElement ?? right;
    const bottom = narrow
      ? (playback?.offsetTop ?? (split ? innerHeight : dock.offsetTop))
      : Math.min(innerHeight, right.offsetTop + right.offsetHeight + inset);
    const edge = (demoPanel ?? right).offsetLeft;
    const width = split ? dock.offsetLeft : narrow ? innerWidth : Math.max(0, edge - start);
    const height = Math.max(0, bottom - top);
    const rows = panels[2].mount ? 3 : 2;
    const tileWidth = Math.max(
      0,
      Math.floor(Math.min(332, width - 2 * inset, ((height - 2 * inset - (rows - 1) * gap) * aspect) / rows)),
    );
    return { left: narrow ? 0 : start, top, width, height, tileWidth, tileHeight: tileWidth / aspect };
  }

  function limit(point) {
    return { x: clamp(point.x, space.x), y: clamp(point.y, space.y) };
  }

  function overlaps(a, b) {
    return Math.abs(a.x - b.x) < space.dx - 0.001 && Math.abs(a.y - b.y) < space.dy - 0.001;
  }

  function closestFree(point, occupied) {
    const xs = [point.x, ...occupied.flatMap(({ x }) => [x - space.dx, x + space.dx])];
    const ys = [point.y, ...occupied.flatMap(({ y }) => [y - space.dy, y + space.dy])];
    return xs
      .flatMap((x) => ys.map((y) => limit({ x, y })))
      .filter((candidate) => occupied.every((other) => !overlaps(candidate, other)))
      .sort((a, b) => distance(a, point) - distance(b, point))[0];
  }

  function placements(views) {
    const result = new Map();
    const automatic = views.filter(({ anchor }) => !anchor);
    automatic.forEach((view, index) => result.set(view, { x: space.x, y: index * space.dy }));
    for (const view of views.filter(({ anchor }) => anchor)) {
      const anchor = limit(view.anchor);
      const point = closestFree(anchor, [...result.values()]);
      if (point) {
        result.set(view, point);
        continue;
      }
      return new Map(views.map((item, i) => [item, { x: space.x, y: i * space.dy }]));
    }
    return result;
  }

  function place(view, point) {
    view.point = point;
    view.panel.style.transform = view.shadow.style.transform = translate(point);
  }

  function animate(view, frames, duration) {
    if (motion.reduced()) return Promise.resolve();
    return Promise.all(
      [view.panel, view.shadow].map((element) => {
        const animation = element.animate(frames, { ...motion.panel, duration });
        animations.add(animation);
        return animation.finished.catch(() => {}).finally(() => animations.delete(animation));
      }),
    );
  }

  function attachCanvas(view) {
    if (!view.canvas) {
      view.canvas = document.createElement('canvas');
      view.canvas.setAttribute('aria-label', sides[view.side].live);
      view.panel.prepend(view.canvas);
      view.stop = view.mount?.stream?.(view.canvas);
    }
    view.panel.querySelector('figcaption').textContent =
      sides[view.side].label + (view.mount.stream ? ' · REAL' : '');
  }

  function reveal(view, point) {
    attachCanvas(view);
    place(view, point);
    view.panel.hidden = view.shadow.hidden = false;
    view.panel.inert = false;
    const entering = animate(view, [hiddenFrame, visibleFrame], 200);
    redraw();
    return entering;
  }

  function remove(view) {
    view.panel.hidden = view.shadow.hidden = true;
    view.stop?.();
    view.stop = null;
    view.canvas?.remove();
    view.canvas = view.point = null;
  }

  async function hide(view, version) {
    view.panel.inert = true;
    await animate(view, [visibleFrame, hiddenFrame], 165);
    if (version === revision) remove(view);
  }

  function syncBounds() {
    const next = measure();
    if (bounds && Object.keys(next).every((key) => next[key] === bounds[key])) return false;
    bounds = next;
    const { left: x, top, width, height, tileWidth, tileHeight } = next;
    Object.assign(area.style, {
      left: `${x}px`,
      top: `${top}px`,
      width: `${width}px`,
      height: `${height}px`,
    });
    area.style.setProperty('--wrist-camera-width', `${tileWidth}px`);
    area.style.setProperty('--wrist-camera-height', `${tileHeight}px`);
    space =
      tileWidth >= 64
        ? {
            x: width - 2 * inset - tileWidth,
            y: height - 2 * inset - tileHeight,
            dx: tileWidth + gap,
            dy: tileHeight + gap,
          }
        : null;
    revision++;
    for (const animation of animations) animation.cancel();
    const visible = panels.filter(({ canvas }) => canvas);
    if (space) {
      for (const [view, point] of placements(visible)) place(view, point);
    } else {
      for (const view of visible) remove(view);
    }
    return true;
  }

  function route(from, to, occupied) {
    const clear = (a, b) =>
      occupied.every((point) => {
        const nearest = {
          x: Math.max(Math.min(a.x, b.x), Math.min(point.x, Math.max(a.x, b.x))),
          y: Math.max(Math.min(a.y, b.y), Math.min(point.y, Math.max(a.y, b.y))),
        };
        return !overlaps(nearest, point);
      });
    if (clear(from, to)) return [to];
    for (const corner of [
      { x: to.x, y: from.y },
      { x: from.x, y: to.y },
    ]) {
      if (clear(from, corner) && clear(corner, to)) return [corner, to];
    }
    return null;
  }

  async function reflow() {
    arranging = true;
    try {
      while (queued && !disposed && !drag) {
        queued = false;
        const version = revision;
        const desired = active && space ? panels.filter(({ enabled, mount }) => enabled && mount) : [];
        await Promise.all(
          panels.filter((view) => view.canvas && !desired.includes(view)).map((view) => hide(view, version)),
        );
        if (queued || version !== revision || !space) continue;

        const targets = placements(desired);
        const movers = desired.filter(
          (view) => view.canvas && distance(view.point, targets.get(view)) > 0.01,
        );
        while (movers.length && !queued && version === revision) {
          const paths = movers.map((view) =>
            route(
              view.point,
              targets.get(view),
              desired.filter((other) => other !== view && other.canvas).map(({ point }) => point),
            ),
          );
          const index = paths.findIndex(Boolean);
          if (index < 0) {
            await Promise.all(movers.map((view) => hide(view, version)));
            break;
          }
          const [view] = movers.splice(index, 1),
            path = paths[index];
          const movement = animate(
            view,
            [view.point, ...path].map((point) => ({ transform: translate(point) })),
            230,
          );
          place(view, targets.get(view));
          await movement;
        }
        if (queued || version !== revision) continue;
        await Promise.all(
          desired.filter(({ canvas }) => !canvas).map((view) => reveal(view, targets.get(view))),
        );
      }
    } finally {
      arranging = false;
      if (!active) area.hidden = true;
    }
  }

  function schedule() {
    queued = true;
    if (!arranging && !drag) void reflow();
  }

  function sync(refreshLayout = false) {
    const wasActive = active;
    const host = demoPanel ?? sceneControls;
    const buttons = host?.querySelectorAll('[data-wrist-camera-side]') ?? [];
    const available =
      !document.body.classList.contains('mobile-device') && (!!demoPanel || (ready && !right.inert));
    active = available && buttons.length > 0;
    if (active) area.hidden = false;
    const resized = active && syncBounds();
    for (const view of panels) {
      const button = buttons[view.side];
      if (!button) continue;
      button.disabled = !available || !view.mount;
      button.classList.toggle('selected', view.enabled && !!view.mount);
      button.setAttribute('aria-pressed', String(view.enabled && !!view.mount));
    }
    const toggle = host?.querySelector('[name="wrist-camera-level"]');
    if (toggle) {
      toggle.closest('label').hidden = panels.some(({ mount }) => mount?.stream);
      toggle.disabled = !available || !panels.some(({ mount }) => mount);
      toggle.checked = level;
      host.querySelector('[data-wrist-camera-space]').hidden =
        !!space || !active || !panels.some(({ enabled }) => enabled);
    }
    if (drag && (!active || !space || !drag.view.enabled || !drag.view.mount)) endDrag(drag.id);
    if (refreshLayout || resized || wasActive !== active) schedule();
  }

  function dragTo(point, desired, occupied) {
    let x = desired.x,
      y = desired.y;
    for (const other of occupied) {
      if (Math.abs(point.y - other.y) < space.dy - 0.001) {
        x = point.x < other.x ? Math.min(x, other.x - space.dx) : Math.max(x, other.x + space.dx);
      }
      if (Math.abs(x - other.x) < space.dx - 0.001) {
        y = point.y < other.y ? Math.min(y, other.y - space.dy) : Math.max(y, other.y + space.dy);
      }
    }
    return { x, y };
  }

  function endDrag(id) {
    if (drag?.id !== id) return;
    const { panel } = drag.view;
    drag = null;
    if (panel.hasPointerCapture(id)) panel.releasePointerCapture(id);
    if (queued) schedule();
  }

  for (const view of panels) {
    const { panel } = view;
    panel.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || drag || arranging || !space) return;
      event.preventDefault();
      const box = panel.getBoundingClientRect();
      drag = { view, id: event.pointerId, x: event.clientX - box.left, y: event.clientY - box.top };
      panel.setPointerCapture(event.pointerId);
    });
    panel.addEventListener('pointermove', (event) => {
      if (drag?.view !== view || drag.id !== event.pointerId || !space) return;
      const desired = limit({
        x: event.clientX - bounds.left - inset - drag.x,
        y: event.clientY - bounds.top - inset - drag.y,
      });
      const occupied = panels.filter((other) => other !== view && other.canvas).map(({ point }) => point);
      const point = dragTo(view.point, desired, occupied);
      if (distance(view.point, point) <= 0.01) return;
      view.anchor = point;
      place(view, point);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      panel.addEventListener(type, ({ pointerId }) => endDrag(pointerId));
    }
  }

  const observer = new ResizeObserver(() => sync());
  observer.observe(left);
  observer.observe(right);
  const inertObserver = new MutationObserver(() => sync());
  inertObserver.observe(right, { attributes: true, attributeFilter: ['inert'] });
  const resize = () => sync();
  window.addEventListener('resize', resize);

  function useMounts(mounts) {
    revision++;
    for (const animation of animations) animation.cancel();
    if (drag) endDrag(drag.id);
    panels.forEach((view) => {
      const mount = mounts?.[view.side];
      if (view.mount === mount) return;
      if (view.canvas) remove(view);
      view.mount = mount;
      view.anchor = null;
    });
    area.setAttribute('aria-label', mounts?.length === 3 ? msg.wrist.cameras : msg.wrist.feed);
    sync(true);
    redraw();
  }

  function cameraControls(head) {
    const title = head ? msg.wrist.cameras : msg.wrist.title;
    return `<section class="wrist-camera-controls" aria-label="${title}"><h3>${title}</h3><div class="wrist-camera-settings"><div class="grip-controls wrist-camera-buttons" role="group" aria-label="${head ? title : msg.wrist.both}">${sides
      .slice(0, head ? 3 : 2)
      .map(
        ({ label, name }, side) =>
          `<button type="button" data-action="wrist-camera-${side}" data-wrist-camera-side="${side}" aria-controls="wrist-camera-${side}" aria-pressed="false" aria-label="${name}"><strong>${label}</strong><span class="icon" aria-hidden="true">${cameraIcon}</span></button>`,
      )
      .join(
        '',
      )}</div><label class="wrist-camera-level"><span>${msg.wrist.horizon}</span>${switchInput('wrist-camera-level', true)}</label><small data-wrist-camera-space hidden>${msg.wrist.space}</small></div></section>`;
  }

  return {
    demoControls: cameraControls(false),
    notebookControls: cameraControls(true),
    sync,

    setReady(value) {
      ready = value;
      sync();
    },
    setScene(mounts, host) {
      sceneControls = host;
      liveMounts = mounts;
      if (!demoPanel) useMounts(mounts);
    },
    setDemoPanel(panel, mounts) {
      if (demoPanel) observer.unobserve(demoPanel);
      demoPanel = panel;
      if (panel) observer.observe(panel);
      useMounts(panel ? mounts : liveMounts);
    },
    get feeds() {
      return panels.map((view) => !!view.mount && view.enabled);
    },
    toggle(side, enabled = !panels[side].enabled) {
      const view = panels[side];
      if (!view?.mount) throw Error('Camera unavailable');
      if (view.enabled === enabled) return;
      view.enabled = enabled;
      view.anchor = null;
      sync(true);
    },
    setLevel(value) {
      level = value;
      sync();
      redraw();
    },
    get level() {
      return level;
    },
    preview(canvas, mount) {
      if (preview) preview.canvas = null;
      preview = canvas ? { canvas, mount } : null;
      redraw();
    },
    get views() {
      const views =
        active && space
          ? panels.filter(({ canvas, mount, enabled }) => canvas && mount && !mount.stream && enabled)
          : [];
      if (preview) views.push(preview);
      return views;
    },
    dispose() {
      disposed = true;
      revision++;
      for (const animation of animations) animation.cancel();
      observer.disconnect();
      inertObserver.disconnect();
      window.removeEventListener('resize', resize);
      panels.forEach(remove);
      area.remove();
    },
  };
}
