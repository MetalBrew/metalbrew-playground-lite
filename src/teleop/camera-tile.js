import { cameraInfo } from '../ui/camera-info.js';
import SettingConfig from '@icon-park/svg/es/icons/SettingConfig';
import Ungroup from '@icon-park/svg/es/icons/Ungroup';
import Close from '@icon-park/svg/es/icons/Close';
import { contain, mirrorFill, fillBleed } from '../gesture/camera-media.js';
import { element, button, attachPopover } from '../ui/controls.js';
import { locale, msg } from '../locales/index.js';

const t = (zh, en) => (locale === 'zh' ? zh : en);

export function cameraHeader(dissolve) {
  const bar = element('header', 'camera-header');
  const name = element('strong', 'camera-group-title');
  const settings = button(msg.createMode.settings, SettingConfig);
  const ungroup = button(t('解散相机组', 'Ungroup cameras'), Ungroup, dissolve);
  const close = button(t('关闭', 'Close'), Close);
  ungroup.classList.add('camera-ungroup');
  close.classList.add('camera-close');
  bar.append(element('i', 'camera-grip'), name, settings, ungroup, close);
  return {
    bar,
    name,
    select(view) {
      if (view?.title.parentElement === bar) return;
      settings.hidden = !view;
      bar.querySelector('.camera-info')?.remove();
      if (!view) {
        settings.popoverTargetElement = null;
        close.onclick = null;
        return;
      }
      settings.before(view.title);
      close.onclick = view.remove;
      attachPopover(settings, view.menu, () => {
        view.dismiss.hidden = !!close.offsetWidth || !!ungroup.offsetWidth;
      });
    },
  };
}

export function cameraTile(id, source, options, { remove, redraw, select }) {
  const panel = element('figure', 'wrist-camera-window');
  panel.dataset.cameraId = id;
  panel.tabIndex = 0;
  const image = element('div', 'camera-image');
  const canvas = element('canvas', 'camera-picture');
  canvas.width = canvas.height = 0;
  const fill = element('canvas', 'camera-fill');
  const plane = element('div', 'camera-plane');
  plane.append(canvas, fill);
  image.append(plane);
  const caption = element('div', 'camera-caption');
  image.append(caption);
  const menu = element('section', 'cr-popover camera-options');
  menu.setAttribute('role', 'dialog');
  menu.setAttribute('aria-label', source.label);
  panel.onfocusin = () => select(panel);
  panel.append(image, menu);
  panel.cameraId = id;
  const view = {
    panel,
    menu,
    remove,
    caption,
    title: cameraInfo(source),
    canvas,
    mount: source.mount,
    painted,
    get level() {
      return options.level;
    },
  };
  const manual = !!source.mount.stream;
  function toggle(text, name) {
    const row = element('label', 'notebook-input', text);
    const input = element('input', '');
    input.type = 'checkbox';
    input.role = 'switch';
    input.checked = options[name];
    input.onchange = () => {
      options[name] = input.checked;
      apply();
    };
    row.append(input);
    menu.append(row);
    return input;
  }
  const horizon = toggle(msg.wrist.horizon, 'level');
  const angle = element('label', 'camera-angle');
  if (manual) {
    const input = element('input', '');
    input.type = 'range';
    input.min = -180;
    input.max = 180;
    input.value = options.angle;
    const output = element('output', '', input.value + '°');
    input.oninput = () => {
      options.angle = input.valueAsNumber;
      output.textContent = input.value + '°';
      apply();
    };
    angle.append(element('span', '', t('手动', 'Manual')), input, output);
    menu.append(angle);
  }
  toggle(t('裁切填充', 'Crop to fill'), 'crop');
  const dismiss = button(t('关闭浮窗', 'Close window'), Close, remove, t('关闭浮窗', 'Close window'));
  menu.append(dismiss);
  view.dismiss = dismiss;
  let lastFill = -Infinity;
  function painted() {
    const now = performance.now();
    if (options.crop || now - lastFill < 65 || !canvas.width || !canvas.height) return;
    lastFill = now;
    const w = 336,
      h = 224;
    const picture = contain(w, h, canvas.width, canvas.height);
    mirrorFill(fill.getContext('2d'), canvas, picture, w, h);
  }
  function apply() {
    angle.hidden = !horizon.checked;
    const degrees = manual && options.level ? options.angle : 0;
    const radians = (degrees * Math.PI) / 180;
    const scale = Math.abs(Math.cos(radians)) + 1.5 * Math.abs(Math.sin(radians));
    plane.style.transform = 'rotate(' + degrees + 'deg) scale(' + (options.crop ? scale : 1 / scale) + ')';
    fill.style.transform = 'scale(' + (options.crop ? 1 : scale * scale) + ')';
    canvas.style.objectFit = options.crop ? 'cover' : 'contain';
    fill.hidden = options.crop;
    fill.style.inset = (-fillBleed / 224) * 100 + '% ' + (-fillBleed / 336) * 100 + '%';
    fill.style.width = 100 + (200 * fillBleed) / 336 + '%';
    fill.style.height = 100 + (200 * fillBleed) / 224 + '%';
    lastFill = -Infinity;
    painted();
    redraw();
  }
  view.update = (next) => {
    menu.setAttribute('aria-label', next.label);
    view.title = cameraInfo(next);
  };
  view.setLevel = (value) => {
    options.level = horizon.checked = value;
    apply();
  };
  apply();
  const stop = source.mount.stream?.(canvas, painted);
  view.dispose = () => {
    if (menu.matches(':popover-open')) menu.hidePopover();
    stop?.();
    view.canvas = null;
    panel.remove();
  };
  return view;
}
