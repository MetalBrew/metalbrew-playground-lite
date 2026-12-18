import Camera from '@icon-park/svg/es/icons/Camera';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import SettingConfig from '@icon-park/svg/es/icons/SettingConfig';
import Stopwatch from '@icon-park/svg/es/icons/Stopwatch';
import Down from '@icon-park/svg/es/icons/Down';
import Info from '@icon-park/svg/es/icons/Info';
import { msg } from '../locales/index.js';
import { createHeaderBackdrop } from '../ui/brand.js';
import { glyph } from '../ui/lite-icons.js';
import { attachPopover, button, element } from './controls.js';
import './topbar.css';

export function createTopbar({ interaction, resetScene, cameras, forceConfig, dragEnabled, onDrag }) {
  const node = element('header', 'cr-topbar');
  const root = interaction.closest('#playground');
  const brand = document.querySelector('.brand');
  const backdrop = createHeaderBackdrop('cr-header-backdrop');
  document.querySelector('#scene-view').append(backdrop);
  const bar = element('div', 'cr-instruments glass');
  node.dataset.languageGroup = 'createMode';
  node.append(bar);
  root.append(node);

  const about = button(msg.createMode.about, Info);
  about.classList.add('cr-about');
  attachPopover(about, interaction);
  const timer = element('div', 'cr-clock');
  timer.innerHTML = glyph(Stopwatch, 18);
  const time = element('span', 'cr-time');
  const rate = element('span', 'cr-rate');
  time.title = msg.ui.duration;
  rate.title = msg.ui.speed;
  timer.append(time, rate);
  const device = element('strong', 'cr-device');
  device.translate = false;
  device.hidden = true;
  const reset = button(msg.createMode.resetScene, Refresh, resetScene);
  reset.classList.add('cr-reset');
  reset.append(element('span', '', msg.createMode.reset));
  bar.append(about, timer, reset, device);

  function popover(trigger, className, content) {
    const menu = element('div', 'cr-popover ' + className);
    menu.innerHTML = content;
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-label', trigger.title);
    bar.append(trigger, menu);
    attachPopover(trigger, menu);
    return menu;
  }
  let cameraMenu;
  if (cameras) {
    const camera = button(msg.wrist.cameras, Camera);
    camera.classList.add('cr-camera');
    camera.append(element('span', '', msg.createMode.camera));
    camera.insertAdjacentHTML('beforeend', glyph(Down, 15));
    cameraMenu = popover(camera, 'cr-camera-menu', cameras);
  }
  let settings, menu;
  if (forceConfig) {
    settings = button(msg.createMode.settings, SettingConfig);
    const { min, max, default: initial } = forceConfig;
    menu = popover(settings, 'cr-drag-menu', `
    <label class="notebook-input"><span><strong>${msg.notebook.dragForce}</strong><small>${msg.notebook.dragHint}</small></span>
        <input type="checkbox" role="switch" data-input="external_force" ${dragEnabled ? 'checked' : ''} aria-label="${msg.notebook.dragForce}"></label>
    <label class="notebook-force"><span>${msg.notebook.strength} <output></output></span>
        <input type="range" class="range-detents" data-force min="${min}" max="${max}" step="0.01" value="${initial}" aria-label="${msg.notebook.strength}" title="${msg.notebook.defaultScale(initial.toFixed(2))}" style="--range-default:calc(9px + (100% - 18px) * ${(initial - min) / (max - min)})"></label>`);
    const drag = menu.querySelector('[data-input]');
    const strength = menu.querySelector('[data-force]');
    const output = menu.querySelector('output');
    function updateDrag() {
      let value = strength.valueAsNumber;
      if (Math.abs(value - initial) < .035) value = initial;
      strength.valueAsNumber = value;
      strength.setAttribute('aria-valuetext', msg.notebook.scale(value.toFixed(2)));
      strength.disabled = !drag.checked;
      output.textContent = value.toFixed(2) + '×';
      onDrag?.(drag.checked, value);
    }
    menu.oninput = updateDrag;
    updateDrag();
  }

  const resize = new ResizeObserver(() => {
    node.style.setProperty('--brand-end', brand.offsetLeft + brand.offsetWidth + 'px');
    for (const popup of [interaction, menu, cameraMenu]) {
      if (popup?.matches(':popover-open')) popup.hidePopover();
    }
  });
  resize.observe(brand);
  resize.observe(node);
  return {
    node, reset, cameraMenu,
    frame(status, speed) {
      if (timer.hidden) return;
      const seconds = Math.floor(status.time);
      const stamp = String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
      if (time.textContent !== stamp) time.textContent = stamp;
      const value = Number.isFinite(speed) ? speed.toFixed(1) + '×' : '—';
      if (rate.textContent !== value) rate.textContent = value;
    },
    environment(info) {
      root.classList.toggle('cr-real', !!info);
      timer.hidden = reset.hidden = !!info;
      if (settings) settings.hidden = !!info;
      device.hidden = !info;
      device.title = device.textContent = info ? info.id : '';
      if (info && menu?.matches(':popover-open')) menu.hidePopover();
    },
    dispose() {
      resize.disconnect();
      backdrop.remove();
      root.classList.remove('cr-real');
      interaction.removeAttribute('popover');
      interaction.ontoggle = interaction.onbeforetoggle = null;
      node.remove();
    },
  };
}
