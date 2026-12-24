import { createResizeHandle } from '../ui/sidebar.js';
import { msg } from '../locales/index.js';

const storageKey = 'playground.explorerWidth';
const minimum = 164,
  maximum = 360,
  initial = 185;
const saved = Number(localStorage.getItem(storageKey));
let width = saved >= minimum && saved <= maximum ? saved : initial;

export function resizeColumn(panels, column) {
  const controller = new AbortController();
  function measure(pointer) {
    const box = column.getBoundingClientRect();
    const limit = parseFloat(getComputedStyle(panels).maxWidth) || innerWidth;
    const available = Math.max(minimum, Math.min(maximum, limit - 390));
    return {
      size: box.width,
      minimum,
      maximum: available,
      length: box.height,
      left: column.offsetLeft - 6,
      top: column.offsetTop,
      marker: pointer ? pointer.y - box.top : box.height / 2,
    };
  }
  function layout() {
    panels.style.setProperty('--column-size', Math.min(width, measure().maximum) + 'px');
  }
  function apply(value) {
    width = Math.round(value);
    layout();
    localStorage.setItem(storageKey, String(width));
  }
  const resize = createResizeHandle(panels, measure, apply, {
    signal: controller.signal,
    label: msg.sidebar.resizeExplorer,
    isUnavailable: () => column.inert,
  });
  resize.handle.className = 'cr-splitter';
  resize.handle.ondblclick = () => apply(initial);
  const observer = new ResizeObserver(() => {
    layout();
    resize.schedule();
  });
  observer.observe(column);
  observer.observe(document.documentElement);
  layout();
  return () => {
    controller.abort();
    observer.disconnect();
    resize.handle.remove();
    panels.style.removeProperty('--column-size');
  };
}
