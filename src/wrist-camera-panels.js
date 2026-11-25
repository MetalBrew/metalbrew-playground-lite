import Camera from '@icon-park/svg/es/icons/Camera';
import { toggleField } from './toggle-field.js';

const sides = [['L', '左'], ['R', '右']];
const gap = 12;
const clamp = (value, max) => Math.min(Math.max(value, 0), Math.max(max, 0));

export function createWristCameraPanels(root, controls, left, right, redraw) {
  const area = document.createElement('aside');
  area.className = 'wrist-camera-area';
  area.setAttribute('aria-label', '腕部相机画面');
  area.hidden = true;
  root.append(area);
  const panels = sides.map(([label, name], side) => {
    const panel = document.createElement('figure');
    panel.id = `wrist-camera-${side}`;
    panel.className = 'wrist-camera-window';
    panel.hidden = true;
    panel.innerHTML = `<figcaption aria-label="${name}手腕相机">${label}</figcaption><span class="wrist-camera-grip" aria-hidden="true"></span>`;
    area.append(panel);
    return { side, panel, canvas: null, position: null, mount: null, enabled: false };
  });
  let ready = false, level = true, availableSpace = false, drag = null, views = [];
  const cameraIcon = Camera({ theme: 'outline', size: 24, fill: 'currentColor' }).replace(/<\?xml[^>]*\?>/, '');

  function layout() {
    if (area.hidden) return;
    const a = left.getBoundingClientRect(), b = right.getBoundingClientRect();
    const start = a.right + gap, end = b.left - gap;
    const top = Math.max(gap, b.top), bottom = Math.min(innerHeight - gap, b.bottom);
    const width = Math.max(0, end - start), height = Math.max(0, bottom - top);
    area.style.left = `${start}px`;
    area.style.top = `${top}px`;
    area.style.width = `${width}px`;
    area.style.height = `${height}px`;
    const count = Math.max(1, views.length);
    const tileWidth = Math.max(0, Math.min(320, width, (height - (count - 1) * gap) * 4 / (3 * count)));
    const hadSpace = availableSpace;
    availableSpace = tileWidth >= 64;
    area.style.setProperty('--wrist-camera-width', `${tileWidth}px`);
    area.style.visibility = availableSpace ? '' : 'hidden';
    controls.querySelector('[data-wrist-camera-space]').hidden = availableSpace;
    const tileHeight = tileWidth * 3 / 4;
    panels.filter(({ canvas }) => canvas).forEach(({ panel, position }, index) => {
      panel.style.left = `${clamp(position?.x ?? width, width - tileWidth)}px`;
      panel.style.top = `${clamp(position?.y ?? index * (tileHeight + gap), height - tileHeight)}px`;
    });
    return !hadSpace && availableSpace;
  }

  function sync() {
    const buttons = [...controls.querySelectorAll('[data-wrist-camera-side]')];
    const active = ready && buttons.length && !right.inert;
    area.hidden = !active;
    let opened = false;
    panels.forEach((view) => {
      const button = buttons[view.side];
      const visible = active && view.mount && view.enabled;
      if (button) {
        button.disabled = !ready || !view.mount;
        button.classList.toggle('selected', view.enabled);
        button.setAttribute('aria-pressed', String(view.enabled));
      }
      if (visible && !view.canvas) {
        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 240;
        canvas.setAttribute('aria-label', `${sides[view.side][1]}手腕相机实时画面`);
        view.canvas = canvas;
        view.panel.prepend(canvas);
        opened = true;
      } else if (!visible && view.canvas) {
        if (drag?.view === view) {
          if (view.panel.hasPointerCapture(drag.id)) view.panel.releasePointerCapture(drag.id);
          drag = null;
        }
        view.canvas.remove();
        view.canvas = null;
        view.position = null;
      }
      view.panel.hidden = !visible;
    });
    const toggle = controls.querySelector('[name="wrist-camera-level"]');
    if (toggle) {
      toggle.disabled = !ready || !panels.some(({ mount }) => mount);
      toggle.checked = level;
    }
    views = panels.filter(({ canvas }) => canvas).map(({ side, mount, canvas }) => ({ side, mount, canvas }));
    if ((layout() || opened) && views.length && availableSpace) redraw();
  }

  for (const view of panels) {
    const { panel } = view;
    panel.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || drag) return;
      event.preventDefault();
      const box = panel.getBoundingClientRect();
      drag = { view, id: event.pointerId, x: event.clientX - box.left, y: event.clientY - box.top };
      panel.setPointerCapture(event.pointerId);
    });
    panel.addEventListener('pointermove', (event) => {
      if (drag?.view !== view || drag.id !== event.pointerId) return;
      const box = area.getBoundingClientRect();
      view.position = {
        x: clamp(event.clientX - box.left - drag.x, box.width - panel.offsetWidth),
        y: clamp(event.clientY - box.top - drag.y, box.height - panel.offsetHeight),
      };
      panel.style.left = `${view.position.x}px`;
      panel.style.top = `${view.position.y}px`;
    });
    panel.addEventListener('lostpointercapture', (event) => { if (drag?.id === event.pointerId) drag = null; });
  }
  const resize = () => { if (layout() && views.length) redraw(); };
  const observer = new ResizeObserver(resize);
  observer.observe(left);
  observer.observe(right);
  const inertObserver = new MutationObserver(sync);
  inertObserver.observe(right, { attributes: true, attributeFilter: ['inert'] });
  window.addEventListener('resize', resize);

  return {
    controls: `<section class="wrist-camera-controls" aria-label="腕部相机"><h3>腕部相机</h3><div class="wrist-camera-settings"><div class="wrist-camera-buttons">${sides.map(([label, name], side) => `<button type="button" data-action="wrist-camera-${side}" data-wrist-camera-side="${side}" aria-controls="wrist-camera-${side}" aria-pressed="false" aria-label="${name}手腕相机"><strong>${label}</strong><span aria-hidden="true">${cameraIcon}</span></button>`).join('')}</div>${toggleField('wrist-camera-level', '地平线矫正', { checked: true })}<small data-wrist-camera-space hidden>侧栏之间空间不足</small></div></section>`,
    sync,
    setReady(value) { ready = value; sync(); },
    setScene(mounts) {
      panels.forEach((view) => { view.mount = mounts?.[view.side]; });
      sync();
      redraw();
    },
    toggle(side) {
      const view = panels[side];
      view.enabled = !view.enabled;
      view.position = null;
      sync();
    },
    setLevel(value) { level = value; redraw(); },
    get level() { return level; },
    get views() { return area.hidden || !availableSpace ? [] : views; },
    dispose() { observer.disconnect(); inertObserver.disconnect(); window.removeEventListener('resize', resize); area.remove(); },
  };
}
