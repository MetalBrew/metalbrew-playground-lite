import { motion } from './lite-motion.js';
import { robotAvatar } from './robot-avatar.js';
import LinkBreak from '@icon-park/svg/es/icons/LinkBreak';
import More from '@icon-park/svg/es/icons/More';
import GameHandle from '@icon-park/svg/es/icons/GameHandle';
import { mountTeleopMenu } from './teleop-menu.js';
import Camera from '@icon-park/svg/es/icons/Camera';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import SettingConfig from '@icon-park/svg/es/icons/SettingConfig';
import Stopwatch from '@icon-park/svg/es/icons/Stopwatch';
import Down from '@icon-park/svg/es/icons/Down';
import { msg } from '../locales/index.js';
import { createHeaderBackdrop } from './brand.js';
import { createPanelFocus } from './focus-backdrop.js';
import { glyph, icon } from './lite-icons.js';
import { attachPopover, button, element, rangeDetent } from './controls.js';
import './topbar.css';
import { mountRobotScreen, robotBadge } from './hmi/screen.js';

export function createTopbar({
  interaction,
  resetScene,
  cameras,
  forceConfig,
  dragEnabled,
  onDrag,
  control,
  display,
  onEffector,
  onLayout,
  teleop,
}) {
  const node = element('header', 'cr-topbar');
  const root = interaction.closest('#playground');
  const brand = document.querySelector('.brand');
  const backdrop = createHeaderBackdrop('cr-header-backdrop');
  document.querySelector('#scene-view').append(backdrop);
  const bar = element('div', 'cr-instruments glass');
  node.dataset.languageGroup = 'createMode';
  node.append(bar);
  root.append(node);

  const timer = element('div', 'cr-clock');
  timer.innerHTML = glyph(Stopwatch, 18);
  const time = element('span', 'cr-time', '--:--');
  const rate = element('span', 'cr-rate');
  time.title = msg.ui.duration;
  rate.title = msg.ui.speed;
  timer.append(time, rate);
  const reset = button(msg.createMode.resetScene, Refresh, resetScene);
  reset.classList.add('cr-reset');
  reset.append(element('span', '', msg.createMode.reset));
  const simulation = element('div', 'cr-sim-controls');
  const tools = element('div', 'cr-scene-tools');
  simulation.append(tools);
  tools.append(timer, reset);
  bar.append(simulation);

  const focus = createPanelFocus(node);
  function popover(trigger, className, content) {
    const menu = element('div', 'cr-popover ' + className);
    menu.innerHTML = content;
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-label', trigger.title);
    bar.append(trigger, menu);
    attachPopover(trigger, menu);
    menu.addEventListener('toggle', () => {
      const open = menu.matches(':popover-open');
      menu.classList.toggle('is-positioned', open);
      focus.toggle(trigger, menu, open);
    });
    return menu;
  }
  const copy = msg.createMode;
  const robot = button(copy.robot, null);
  robot.hidden = !onLayout;
  robot.classList.add('cr-robot');
  let avatar = robotAvatar();
  const name = element('span', 'cr-robot-name');
  const badge = element('strong');
  robot.translate = false;
  robot.removeAttribute('aria-label');
  robot.replaceChildren(avatar, name, badge);
  const consolePanel = popover(robot, 'cr-robot-console', '');
  const disconnect = button(copy.releaseControl, LinkBreak, () => control({ type: 'stop-controller' }));
  disconnect.hidden = true;
  disconnect.classList.add('cr-disconnect');
  robot.after(disconnect);
  const screen = element('div', 'cr-hmi');
  const instances = element('section', 'nb-layout');
  consolePanel.append(instances, screen);
  const hmi = mountRobotScreen(screen, badge, control, display, onEffector);
  let refreshLayout;
  consolePanel.onbeforetoggle = (event) => {
    if (event.newState !== 'open') return;
    consolePanel.style.setProperty('--robot-top', robot.getBoundingClientRect().bottom + 13 + 'px');
    refreshLayout = onLayout(instances);
  };
  let selected = null,
    states,
    physical = false;
  let picker, teleopControls;
  if (teleop) {
    const teleopButton = button(copy.teleop, GameHandle);
    teleopButton.classList.add('cr-teleop');
    teleopButton.append(element('span', '', copy.teleop));
    teleopButton.insertAdjacentHTML('beforeend', glyph(Down, 14));
    const end = button(copy.endTeleop);
    end.classList.add('cr-end-teleop');
    end.dataset.action = 'end-teleop';
    end.innerHTML = icon('stop', 15);
    end.append(element('span', '', copy.end));
    end.hidden = true;
    const menu = popover(teleopButton, 'cr-teleop-menu', '');
    const group = element('div', 'cr-teleop-control');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', copy.teleop);
    teleopControls = element('div', 'cr-sim-controls');
    teleopButton.before(teleopControls);
    teleopControls.append(group);
    group.append(teleopButton, end);
    picker = mountTeleopMenu(menu, teleopButton, teleop, (active) => {
      group.classList.toggle('is-active', active);
      end.hidden = !active;
      fitControls();
    });
  }
  let cameraMenu, cameraCount;
  if (cameras) {
    const camera = button(msg.wrist.cameras, Camera);
    camera.classList.add('cr-camera');
    camera.append(element('span', '', msg.createMode.camera));
    cameraCount = element('b', 'camera-count', '0');
    camera.append(cameraCount);
    cameraMenu = popover(camera, 'cr-camera-menu', '');
  }
  let settings, menu, setForce;
  if (forceConfig) {
    settings = button(msg.notebook.dragForce, SettingConfig);
    const { min, max, default: initial } = forceConfig;
    menu = popover(
      settings,
      'cr-drag-menu',
      `
    <label class="notebook-input"><span><strong>${msg.notebook.dragForce}</strong><small>${msg.notebook.dragHint}</small></span>
        <input type="checkbox" role="switch" data-input="external_force" ${dragEnabled ? 'checked' : ''} aria-label="${msg.notebook.dragForce}"></label>
    <label class="notebook-force"><span>${msg.notebook.strength} <output></output></span>
        <input type="range" data-force min="${min}" max="${max}" step="0.01" value="${initial}" aria-label="${msg.notebook.strength}" title="${msg.notebook.defaultScale(initial.toFixed(2))}"></label>`,
    );
    const drag = menu.querySelector('[data-input]');
    const strength = menu.querySelector('[data-force]');
    const output = menu.querySelector('output');
    const readStrength = rangeDetent(strength, initial, 0.035);
    function updateDrag() {
      const value = readStrength();
      strength.setAttribute('aria-valuetext', msg.notebook.scale(value.toFixed(2)));
      strength.disabled = !drag.checked;
      output.textContent = value.toFixed(2) + '×';
      onDrag?.(drag.checked, value);
    }
    setForce = (enabled, value) => {
      drag.checked = enabled;
      strength.valueAsNumber = value;
      updateDrag();
    };
    menu.oninput = updateDrag;
    updateDrag();
  }

  const more = button(copy.more, More);
  const overflow = popover(more, 'cr-overflow', '');
  const divide = element('span', 'cr-instrument-divider');
  robot.before(divide);
  divide.hidden = !onLayout;
  const optional = [bar.querySelector('.cr-camera'), settings].filter(Boolean);
  function collapse(value) {
    more.hidden = !value || !optional.some((item) => item !== settings || !physical);
    if (settings) settings.hidden = physical;
    for (const item of optional) {
      if (value) overflow.append(item);
      else divide.before(item);
    }
  }
  function fitControls() {
    node.style.setProperty('--brand-end', brand.offsetLeft + brand.offsetWidth + 'px');
    collapse(false);
    const stacked = getComputedStyle(node).flexDirection === 'column';
    const left = stacked ? 0 : (node.querySelector('.sim2real-panel')?.offsetWidth ?? 0);
    if (bar.offsetWidth + left + 14 > node.clientWidth) collapse(true);
  }
  simulation.ontransitionend = (event) => {
    if (event.propertyName === 'grid-template-columns') fitControls();
  };
  const resize = new ResizeObserver(() => {
    fitControls();
    for (const popup of [menu, cameraMenu, consolePanel, picker?.menu, overflow]) {
      if (popup?.matches(':popover-open')) popup.hidePopover();
    }
  });
  const robotResize = new ResizeObserver(fitControls);
  robotResize.observe(robot);
  resize.observe(brand);
  resize.observe(node);
  return {
    node,
    reset,
    cameraMenu,
    cameraCount,
    setForce,
    picker,
    togglePanel: focus.toggle,
    refreshLayout() {
      if (consolePanel.matches(':popover-open')) refreshLayout?.();
    },
    instances(items, id, real = false) {
      const target = items.find((r) => r.id === id);
      picker?.target(real || robot.disabled ? null : target);
      if (selected === target || (real && selected?.deviceId && selected.id === id)) return;
      const animate =
        selected && (selected.id !== target?.id || selected.color !== target?.color) && !motion.reduced();
      const width = robot.offsetWidth;
      selected = target;
      disconnect.hidden = true;
      const next = robotAvatar(target?.color, real, !target);
      avatar.replaceWith(next);
      avatar = next;
      name.textContent = target?.id ?? copy.noRobot;
      screen.hidden = real || !target;
      hmi.reset();
      if (!target) badge.textContent = '';
      else if (real) badge.textContent = 'REAL';
      else if (robot.disabled) badge.textContent = copy.robotUnavailable;
      else hmi.update(states?.[target.id]);
      if (animate) {
        const after = robot.offsetWidth;
        if (width !== after) robot.animate([{ width: width + 'px' }, { width: after + 'px' }], motion.panel);
        for (const part of [avatar, name, badge]) {
          part.animate(
            [
              { opacity: 0, translate: '0 4px' },
              { opacity: 1, translate: '0 0' },
            ],
            motion.panel,
          );
        }
      }
    },
    sceneError(message) {
      const stopped = !!message;
      robot.disabled = stopped;
      picker?.target(stopped || physical ? null : selected);
      if (settings) settings.disabled = stopped;
      robot.title = message || copy.robot;
      hmi.reset();
      if (stopped) {
        picker?.close();
        for (const panel of [consolePanel, menu]) {
          if (panel?.matches(':popover-open')) panel.hidePopover();
        }
        if (selected) badge.textContent = copy.robotUnavailable;
        rate.textContent = '—';
      } else if (selected && !physical) hmi.update(states?.[selected.id]);
      fitControls();
    },
    frame(status, speed) {
      if (physical) return;
      states = status.robots;
      if (robot.disabled) return;
      if (selected) hmi.update(states?.[selected.id]);
      const seconds = Math.floor(status.time);
      const stamp = Number.isFinite(status.time)
        ? String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0')
        : '--:--';
      if (time.textContent !== stamp) time.textContent = stamp;
      const value = Number.isFinite(speed) ? speed.toFixed(1) + '×' : '—';
      if (rate.textContent !== value) rate.textContent = value;
    },
    remoteStatus(device, owner) {
      if (!physical || selected?.id !== device.id) return;
      const state = device.idleError
        ? 'FAULT'
        : device.stopping || (device.acquiring && !device.running)
          ? 'BUSY'
          : device.running
            ? 'RUN'
            : 'IDLE';
      const hide = state !== 'RUN' || !owner;
      if (hide && document.activeElement === disconnect) robot.focus();
      disconnect.hidden = hide;
      badge.dataset.state = state;
      badge.textContent = robotBadge(state, owner, true);
    },
    environment(real) {
      if (physical === real) return;
      physical = real;
      root.classList.toggle('cr-real', real);
      simulation.inert = real;
      if (teleopControls) teleopControls.inert = real;
      if (real) picker?.close();
      if (real && menu?.matches(':popover-open')) menu.hidePopover();
      if (motion.reduced()) fitControls();
      else if (settings) settings.hidden = real;
    },
    dispose() {
      node.inert = true;
      for (const menu of node.querySelectorAll(':popover-open')) menu.hidePopover();
      focus.dispose();
      hmi.dispose();
      resize.disconnect();
      robotResize.disconnect();
      backdrop.remove();
      root.classList.remove('cr-real');
      const slide = node.getAnimations().find((a) => a.transitionProperty === 'translate');
      if (slide) void slide.finished.catch(() => {}).then(() => node.remove());
      else node.remove();
    },
  };
}
