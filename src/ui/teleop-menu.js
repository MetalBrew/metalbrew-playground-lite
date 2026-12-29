import Announcement from '@icon-park/svg/es/icons/Announcement';
import { defaultIK } from '../workspace/ik.js';
import { ikPicker, updateIK } from './ik-picker.js';
import { msg } from '../locales/index.js';
import { gestureIcon } from '../gesture/graphics.js';
import { element } from './controls.js';
import { motion } from './lite-motion.js';
import { glyph, icon } from './lite-icons.js';
import { robotAvatar } from './robot-avatar.js';

export function targetBadge(robot) {
  const badge = element('span', 'teleop-target');
  badge.style.setProperty('--robot-color', robot.color);
  badge.append(robotAvatar(robot.color), element('bdi', '', robot.id));
  return badge;
}

export function mountTeleopMenu(menu, trigger, { ui, start }, onActive) {
  const copy = msg.createMode;
  const title = element('header', '');
  const label = element('span', '', copy.teleop);
  title.append(label);
  const grid = element('div', 'input-methods');
  const demo = element('button', 'teleop-demo');
  demo.type = 'button';
  demo.dataset.action = 'demo';
  demo.innerHTML = `${glyph(Announcement, 18)}<span>${msg.ui.watchDemo}</span>${icon('arrow', 18)}`;
  demo.onclick = () => menu.hidePopover();
  const choices = element('div', 'teleop-choices');
  const solver = element('div', 'teleop-ik', 'IK');
  const picker = ikPicker(false);
  let ik = defaultIK;
  function select(mode) {
    ik = mode;
    updateIK(picker, ik, select);
  }
  select(ik);
  solver.append(picker);
  choices.append(solver, grid);
  const setup = element('div', 'teleop-setup');
  const back = element('button', 'teleop-back');
  back.type = 'button';
  back.setAttribute('aria-label', copy.teleop);
  back.innerHTML = icon('back', 18);
  back.hidden = setup.hidden = true;
  title.prepend(back);
  let active, cancel, resize;
  function stopSetup() {
    cancel?.();
    cancel = null;
  }
  function reset() {
    stopSetup();
    setup.replaceChildren();
    label.textContent = msg.createMode.teleop;
    back.hidden = setup.hidden = true;
    choices.hidden = false;
    menu.scrollTop = 0;
  }
  function showPage(next, update) {
    const height = menu.offsetHeight;
    resize?.cancel();
    update();
    if (motion.reduced()) return;
    const after = menu.offsetHeight;
    if (after !== height) resize = menu.animate({ height: [height + 'px', after + 'px'] }, motion.panel);
    next.animate(
      { opacity: [0, 1], translate: [next === choices ? '-14px 0' : '14px 0', '0 0'] },
      motion.panel,
    );
    label.animate({ opacity: [0, 1], translate: ['0 4px', '0 0'] }, motion.loadingExit);
  }
  back.onclick = () => {
    const key = setup.dataset.input;
    showPage(choices, reset);
    grid.querySelector(`[data-method="${key}"]`).focus({ preventScroll: true });
  };
  menu.addEventListener('beforetoggle', (event) => {
    if (event.newState === 'closed') stopSetup();
    else {
      resize?.cancel();
      demo.hidden = !ui.hasDemo();
      reset();
    }
  });
  function open(method) {
    if (trigger.disabled || trigger.hidden) return;
    if (active) return start(active);
    if (!menu.matches(':popover-open')) menu.showPopover();
    if (!method) return;
    if (method !== 'phone' && method !== 'vr-setup') {
      menu.hidePopover();
      start(method);
      return;
    }
    showPage(setup, () => {
      reset();
      choices.hidden = true;
      back.hidden = setup.hidden = false;
      setup.dataset.input = method;
      label.textContent = msg.createMode.methods[method];
      const host = element('div', '');
      setup.append(host);
      cancel = ui.configureTeleop(method, host, () => {
        if (!menu.matches(':popover-open') || !setup.contains(host)) return;
        if (start(method === 'phone' ? 'phone' : 'vr')) cancel = null;
        menu.hidePopover();
      });
    });
    back.focus({ preventScroll: true });
  }
  trigger.onclick = (event) => {
    if (!active) return;
    event.preventDefault();
    open();
  };
  for (const [key, symbol] of [['mouse', 'mouse'], ['vr-setup', 'vr'], ['phone', 'phone'], ['gesture']]) {
    const card = element('button', 'method-card');
    card.type = 'button';
    card.dataset.method = key;
    card.innerHTML = symbol ? icon(symbol, 30) : gestureIcon(27, 2.5);
    card.append(element('span', '', copy.methods[key]));
    card.onclick = () => open(key);
    grid.append(card);
  }
  grid.append(demo);
  menu.append(title, choices, setup);
  return {
    menu,
    open,
    close() {
      if (menu.matches(':popover-open')) menu.hidePopover();
    },
    get ik() {
      return ik;
    },
    get active() {
      return active;
    },
    mark(method) {
      active = method;
      trigger.setAttribute('aria-haspopup', active ? 'false' : 'dialog');
      onActive(!!active);
    },
    target(robot) {
      trigger.disabled = !robot;
      title.querySelector('.teleop-target')?.remove();
      if (robot) {
        title.append(targetBadge(robot));
        picker.style.setProperty('--robot-color', robot.color);
      }
    },
  };
}
