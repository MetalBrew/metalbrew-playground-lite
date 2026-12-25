import { positionButton } from './placement.js';
import { updateKeyedList } from '../ui/list.js';
import { robotAvatar } from '../ui/robot-avatar.js';
import { disconnectButton } from '../ui/disconnect.js';
import Connect from '@icon-park/svg/es/icons/Connect';
import Edit from '@icon-park/svg/es/icons/Edit';
import Plus from '@icon-park/svg/es/icons/Plus';
import Close from '@icon-park/svg/es/icons/Close';
import Delete from '@icon-park/svg/es/icons/Delete';
import Check from '@icon-park/svg/es/icons/Check';
import { button, element } from '../ui/controls.js';
import { locale, msg } from '../locales/index.js';
import { layout, newIdentity, robotModels } from '../workspace/layout.js';

const text = (zh, en) => (locale === 'zh' ? zh : en);
function actuator(key) {
  if (!key || key === 'none') return text('空腕', 'No tool');
  if (key === 'paddle') return text('球拍', 'Paddle');
  return key === 'gripper' ? msg.ui.gripper : 'WUJI Hand 2';
}

export function connectButton(popup, add) {
  const connect = button(msg.robot.connectRobot, Connect, () => add(popup, connect), msg.robot.connectRobot);
  connect.classList.add('nb-add', 'nb-connect');
  connect.setAttribute('aria-expanded', 'false');
  connect.setAttribute('aria-controls', 'sim2real-options');
  return connect;
}

export function editRobots(
  panel,
  current,
  select,
  apply,
  { enhanceSelect, animateLayout },
  highlight,
  place,
  connection,
) {
  const popup = panel.closest('[popover]');
  const header = element('header', '');
  header.append(element('strong', '', msg.createMode.robot));
  const items = element('div', 'nb-robot-list');
  const add = text('添加 SIM', 'Add SIM');
  const create = button(add, Plus, () => edit(), add);
  create.classList.add('nb-add');
  const error = element('p', '');
  error.role = 'alert';
  const actions = element('footer', '');
  actions.append(create);
  if (connection) actions.append(connectButton(popup, connection.add));
  panel.replaceChildren(header, items, actions, error);
  let robots, settings;
  async function submit(change) {
    items.inert = create.disabled = true;
    try {
      await apply(change);
      list();
      return true;
    } catch (reason) {
      error.textContent = reason.message;
    } finally {
      items.inert = false;
      create.disabled = !!items.querySelector('form');
    }
  }
  function list() {
    animateLayout([items], renderRows);
  }
  const rows = new Map();
  function renderRows() {
    highlight();
    const state = current();
    settings = state.settings;
    robots = layout(settings);
    create.disabled = state.real;
    error.textContent = '';
    items.querySelector('form')?.remove();
    const entries = [
      ...robots.map((robot) => ({ robot, real: false })),
      ...state.devices.map((robot) => ({ robot, real: true })),
    ];
    updateKeyedList(
      items,
      rows,
      entries,
      ({ robot, real }) => (real ? 'real/' : 'sim/') + robot.id,
      ({ robot, real }, row) => {
        if (!row?.isConnected || row.dataset.confirming) row = robotRow(robot.id, real);
        row.inert = false;
        const selected = real === state.real && robot.id === (real ? state.remote : state.selected);
        row.dataset.active = String(selected);
        const choose = row.firstChild;
        choose.setAttribute('aria-pressed', String(selected));
        const model = robotModels[robot.model].name;
        const tool =
          robot.effector === 'mixed'
            ? ['left', 'right']
                .map((side) => {
                  const name = actuator(robot.tools[side]);
                  return (locale === 'zh' ? msg.common[side] : side === 'left' ? 'L ' : 'R ') + name;
                })
                .join('  /  ')
            : actuator(robot.effector);
        const summary = model + ' · ' + tool;
        choose.querySelector('small').textContent = summary;
        choose.title = real ? [robot.deviceId, robot.address, summary].join(' · ') : summary;
        if (!real) {
          choose.firstChild.style.color = robot.color;
          row.lastChild.inert = state.real;
        } else {
          choose.querySelector('.nb-access').textContent =
            robot.controlAllowed === false
              ? text('只读', 'Read only')
              : robot.ethernet
                ? msg.robot.ethernet
                : 'Wi-Fi';
        }
        return row;
      },
    );
  }
  function robotRow(id, real) {
    const row = element('div', 'nb-robot-row');
    row.dataset.backend = real ? 'real' : 'sim';
    const choose = button(id, null, async () => {
      if (row.dataset.active === 'true') return;
      try {
        await select(row.dataset.backend, id);
        list();
      } catch (reason) {
        error.textContent = reason.message;
      }
    });
    choose.removeAttribute('aria-label');
    const description = element('span', 'nb-robot-description');
    const title = element('strong', '');
    title.append(
      element('bdi', '', id),
      element('span', real ? 'real-badge' : 'sim-badge', real ? 'REAL' : 'SIM'),
    );
    if (real) title.append(element('span', 'nb-access'));
    description.append(title, element('small', ''));
    choose.replaceChildren(robotAvatar(undefined, real), description);
    row.append(choose);
    if (real) {
      row.append(disconnectButton(() => connection.disconnect(id), id));
      return row;
    }
    const tools = element('div', 'nb-row-tools');
    const change = button(text('编辑', 'Edit'), Edit, () =>
      edit(
        row,
        robots.find((r) => r.id === id),
      ),
    );
    const remove = button(msg.createMode.delete, Delete, () => {
      const confirm = button(msg.createMode.delete, Check, () => submit({ action: 'remove', id }));
      confirm.classList.add('nb-remove');
      row.dataset.confirming = 'true';
      tools.replaceChildren(button(msg.createMode.cancel, Close, list), confirm);
    });
    row.onpointerenter = () => {
      if (!tools.inert) highlight(id);
    };
    row.onpointerleave = () => highlight();
    tools.append(change, remove);
    row.append(tools);
    return row;
  }
  function edit(row, robot) {
    const { id, color } = robot ?? newIdentity(robots);
    highlight();
    const form = element('form', 'nb-robot-row');
    const name = element('input', '');
    name.value = id;
    name.required = true;
    name.pattern = '[a-zA-Z][a-zA-Z0-9_\\-]*';
    name.spellcheck = false;
    name.setAttribute('aria-label', 'ID');
    const identity = element('div', 'nb-identity');
    const type = element('select', '');
    type.setAttribute('aria-label', text('机器人型号', 'Robot model'));
    for (const [key, model] of Object.entries(robotModels)) type.add(new Option(model.name, key));
    type.value = robot?.model ?? (settings.mode === 'dynamics' ? 'semi_lv1_lift' : 'semi_lv1');
    const tool = element('select', '');
    tool.setAttribute('aria-label', msg.createMode.actuator);
    const locked = robot && current().locked(robot.id);
    type.disabled = !!locked;
    function updateTools() {
      const keys = robotModels[type.value].effectors;
      tool.replaceChildren(...keys.map((key) => new Option(actuator(key), key)));
      tool.disabled = locked || keys.length === 1;
    }
    updateTools();
    if (robot) tool.value = robot.effector;
    type.onchange = updateTools;
    const idLabel = element('label', '', 'ID');
    idLabel.htmlFor = name.id = 'nb-robot-id';
    const modelLabel = element('label', '', text('型号', 'Model'));
    const toolLabel = element('label', '', msg.createMode.actuator);
    identity.append(idLabel, name, modelLabel, type, toolLabel, tool);
    const save = button(text('保存', 'Save'), Check);
    save.type = 'submit';
    save.classList.add('primary');
    error.textContent = '';
    form.append(robotAvatar(color), identity, button(msg.createMode.cancel, Close, list), save);
    function saveRobot() {
      const values = { model: type.value, effector: tool.value, color };
      return submit(
        robot
          ? { action: 'edit', id, name: name.value, ...values }
          : { action: 'add', id: name.value, ...values },
      );
    }
    identity.append(
      positionButton(async () => {
        if (!form.reportValidity()) return;
        const changed =
          !robot || name.value !== id || type.value !== robot.model || tool.value !== robot.effector;
        if (changed && !(await saveRobot())) return;
        popup.hidePopover();
        place(name.value);
      }),
    );
    form.onsubmit = (event) => {
      event.preventDefault();
      void saveRobot();
    };
    form.onkeydown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        list();
      }
    };
    animateLayout([items], () => {
      if (row) row.replaceWith(form);
      else items.append(form);
      enhanceSelect(type);
      enhanceSelect(tool);
    });
    for (const other of items.children) if (other !== form) other.inert = true;
    create.disabled = true;
    modelLabel.htmlFor = type.nextElementSibling.id = 'nb-model-choice';
    toolLabel.htmlFor = tool.nextElementSibling.id = 'nb-tool-choice';
    name.focus({ preventScroll: true });
    name.setSelectionRange(id.length, id.length);
    form.scrollIntoView({ block: 'nearest' });
  }
  const cleanup = (event) => {
    if (event.newState === 'closed') {
      highlight();
      popup.removeEventListener('toggle', cleanup);
    }
  };
  popup.addEventListener('toggle', cleanup);
  list();
  return list;
}
