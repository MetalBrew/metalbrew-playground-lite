import { canChangeEffector, robotModels } from '../../workspace/layout.js';
import { icon as liteIcon } from '../lite-icons.js';
import { motion } from '../lite-motion.js';
import { locale, msg } from '../../locales/index.js';
import { edgeViewport, observeScrollEdges } from '../list.js';
import './screen.css';

const letters = {
  A: [14, 17, 17, 31, 17, 17, 17],
  B: [15, 17, 17, 15, 17, 17, 15],
  D: [15, 17, 17, 17, 17, 17, 15],
  E: [31, 1, 1, 15, 1, 1, 31],
  F: [31, 1, 1, 15, 1, 1, 1],
  I: [14, 4, 4, 4, 4, 4, 14],
  L: [1, 1, 1, 1, 1, 1, 31],
  N: [17, 19, 21, 25, 17, 17, 17],
  R: [15, 17, 17, 15, 5, 9, 17],
  S: [30, 1, 1, 14, 16, 16, 15],
  T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14],
  Y: [17, 17, 10, 4, 4, 4, 4],
};

function board(canvas, state, previous) {
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  const start = performance.now();
  function paint(now) {
    const t = previous && !motion.reduced() ? (now - start) / 400 : 1;
    ctx.clearRect(0, 0, 480, 77);
    for (let x = 0; x < 42; x++) {
      const phase = (t - (0.52 * x) / 41) / 0.48;
      const word = phase < 0.5 ? previous : state;
      const size = Math.min(1, Math.abs(phase * 2 - 1));
      const radius = 3.9 * size * size * (3 - 2 * size);
      const letter = letters[word[Math.floor((x - 1) / 6)]];
      ctx.fillStyle = colors[word];
      for (let y = 0; y < 7; y++) {
        ctx.globalAlpha = letter?.[y] & (1 << ((x - 1) % 6)) ? 1 : 0.1875;
        ctx.beginPath();
        ctx.arc(8.35 + x * 11.3, y * 11 + 5.5, radius, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
    if (t < 1 && canvas.isConnected) requestAnimationFrame(paint);
  }
  paint(start);
}

const colors = { STBY: '#d1d9df', IDLE: '#15ffbf', RUN: '#75ceff', BUSY: '#ffc563', FAULT: '#ff9195' };
const text = (zh, en) => (locale === 'zh' ? zh : en);
const icon = (id, size = 34) =>
  `<i aria-hidden="true" style="--size:${size}px;--x:${-(id % 8) * size}px;--y:${-Math.floor(id / 8) * size}px"></i>`;
const button = (id, content, style = '', label = '') =>
  `<button type="button" data-screen="${id}" class="${style}"${label ? ` aria-label="${label}" title="${label}"` : ''}>${content}</button>`;
const time = (seconds) =>
  [Math.floor(seconds / 60), Math.floor(seconds % 60)].map((n) => String(n).padStart(2, '0')).join(':');

const escapeText = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
const systemTitle = () => text('系统状态', 'System status');
const exitTitle = (state) => (state === 'RUN' ? text('退出运行', 'Exit RUN') : msg.createMode.standby);
const cameraNames = () => [
  text('左腕相机', 'Left wrist'),
  text('右腕相机', 'Right wrist'),
  text('全局相机', 'Global camera'),
];

function heading(title, subtitle = '') {
  return (
    '<div class="hmi-heading">' +
    button('back', icon(28), '', msg.createMode.screenBack) +
    title +
    (subtitle ? '<span>' + subtitle + '</span>' : '') +
    '</div>'
  );
}

function section(key, glyph, name, value, rows, tone = 'var(--mint)') {
  return `<details class="disclosure" data-section="${key}" style="--tone:${tone}">
    <summary>${glyph == null ? '' : '<span>' + icon(glyph) + '</span>'}
      <div>${name}${value ? '<b>' + value + '</b>' : ''}</div>${icon(38, 26)}
    </summary>${rows}</details>`;
}

function info(name, value, glyph) {
  return (
    '<div class="hmi-value">' +
    (glyph ? icon(glyph) : '') +
    (name ? '<span>' + name + '</span>' : '') +
    '<output>' +
    value +
    '</output></div>'
  );
}

function feedback(meta) {
  const hands = new Set(meta.hand_q?.flat());
  const groups = [new Map(), new Map()];
  const joints = meta.feedback;
  for (const { name, q, slide } of joints ?? []) {
    if (!name || !Number.isInteger(q) || q === meta.lift?.qadr) continue;
    const hand = hands.has(q);
    const prefix = name.match(/^[A-Z]_/i)?.[0] ?? '';
    const local = name.slice(prefix.length);
    const side = local.startsWith('left')
      ? msg.common.left
      : local.startsWith('right')
        ? msg.common.right
        : '';
    const group =
      prefix.replace('_', ' · ') +
      (side ? side + (hand ? text('手', ' hand') : text('臂', ' arm')) : text('躯干', 'Body'));
    const label = local
      .replace(/^(left|right)[_/](?:[lr]_|dm_\w+?_)?/, '')
      .replace(/_(link|joint)$/, '')
      .replace('_finger', '')
      .replaceAll('_', ' ');
    const map = groups[Number(hand)];
    if (!map.has(group)) map.set(group, []);
    map
      .get(group)
      .push(
        `<div><span>${escapeText(label)}</span><output data-q="${q}" ${slide ? 'data-slide' : ''}>—</output></div>`,
      );
  }
  const end = meta.end_effector === 'gripper' ? msg.ui.gripper : text('灵巧手', 'Hands');
  let html = groups
    .map((map, hand) => {
      if (!map.size) return '';
      const key = hand ? 'hand' : 'joints';
      const count = [...map.values()].reduce((n, rows) => n + rows.length, 0);
      const rows = [...map]
        .map(([group, values], i) =>
          section(key + i, null, group, '', '<div class="hmi-angles">' + values.join('') + '</div>'),
        )
        .join('');
      return section(
        key,
        hand ? 13 : 9,
        hand ? end : text('关节角', 'Joint angles'),
        count + text(' 个关节', ' joints'),
        rows,
      );
    })
    .join('');
  if (meta.lift)
    html += section(
      'lift',
      10,
      text('升降柱', 'Lift'),
      '',
      `<div class="hmi-value"><span>${text('高度', 'Height')}</span><output data-q="${meta.lift.qadr}" data-slide>—</output></div>`,
    );
  const models = {
    semi_lv1: [text('LV1 半身版', 'LV1 torso'), 'Semi-MetalBrew-LV1'],
    semi_lv1_lift: [text('LV1 半身升降版', 'LV1 torso with lift'), 'Semi-MetalBrew-LV1-Lift'],
  };
  const model = models[meta.robot];
  if (model) html += section('model', 6, text('机型', 'Model'), model[0], info('', model[1]));
  return html;
}

function systemList(current, meta, name, glyph) {
  const { state, task, hz, error } = current;
  const copy = msg.createMode;
  const phase = {
    STBY: text('已失能', 'Disabled'),
    IDLE: text('待命', 'Idle'),
    BUSY:
      current.phase === 'enter_app'
        ? text('进入应用', 'Starting app')
        : current.phase === 'ramp_down'
          ? text('缓停中', 'Stopping')
          : text('缓启中', 'Starting'),
    RUN: task ? text('运行中', 'Running') : name,
    FAULT: text('故障', 'Fault'),
  }[state];
  let content = '';
  if (state === 'STBY') content = button('idle', '<span>' + icon(39) + '</span>' + copy.idle, 'hmi-service');
  if (state === 'IDLE' || (state === 'RUN' && !task))
    content = button('stop', '<span>' + icon(27) + '</span>' + exitTitle(state), 'hmi-service hmi-end');
  if (error) content += '<div class="hmi-error">' + escapeText(error) + '</div>';
  if (task) {
    content +=
      '<div class="hmi-task">' +
      button(
        'task',
        '<span>' + icon(glyph) + '</span><div>' + name + '<b>' + state + ' &nbsp;<time></time></b></div>',
        '',
        copy.currentTask,
      ) +
      button('stop', icon(27), 'hmi-end', copy.stopTask) +
      button('task', icon(29), '', copy.currentTask) +
      '</div>';
  }
  content += info(text('当前状态', 'State'), phase + (hz ? ' · ' + hz + ' Hz' : ''));
  const mounts = meta.cameraMounts ?? [];
  if (mounts.some(Boolean)) {
    const names = cameraNames();
    const cameras = [2, 0, 1]
      .map((i) => (mounts[i] ? button('view-' + i, names[i] + icon(29, 26), 'hmi-value') : ''))
      .join('');
    content += section(
      'camera',
      31,
      text('相机', 'Cameras'),
      mounts.filter(Boolean).length + ' / 3',
      cameras,
    );
  }
  return (
    heading(systemTitle(), text('SYS STATUS', '')) +
    edgeViewport(
      'hmi-scroll',
      '<div class="hmi-list">' +
        content +
        feedback(meta) +
        '</div>' +
        '<svg class="hmi-thumb" width="480" height="480" aria-hidden="true"><path d="M472 112V400A72 72 0 0 1 445 456" pathLength="100" fill="none" stroke="white" stroke-width="5" stroke-linecap="round"/></svg>',
    )
  );
}

function watchList(list) {
  const release = observeScrollEdges(list);
  const thumb = list.parentNode.querySelector('.hmi-thumb path');
  function update() {
    const extent = list.scrollHeight - list.clientHeight;
    thumb.style.display = extent > 0 ? '' : 'none';
    if (extent <= 0) return;
    const length = Math.max(6, (100 * list.clientHeight) / list.scrollHeight);
    thumb.setAttribute('stroke-dasharray', length + ' 100');
    thumb.setAttribute('stroke-dashoffset', (-(100 - length) * list.scrollTop) / extent);
  }
  const resize = new ResizeObserver(update);
  for (const row of list.children) resize.observe(row);
  list.onscroll = update;
  update();
  return () => {
    resize.disconnect();
    release();
  };
}

function home(current, meta, name, glyph) {
  const { state, task } = current;
  const cameras = meta.cameraMounts?.filter(Boolean).length ?? 0;
  const model = robotModels[meta.model];
  const hand = meta.end_effector === 'wuji_hand2';
  const identity = `<b class="hmi-id" style="--robot-color:${meta.color}">${escapeText(meta.id)}</b>`;
  const strip = `<div class="hmi-strip">${identity}<span>${model.name}</span><span>${hand ? 'Hand 2' : msg.ui.gripper}</span>
    <span>${icon(31, 23)}${cameras}</span><b>SIM</b></div>`;
  const matrix =
    '<canvas class="hmi-board" width="960" height="154" role="img" aria-label="' + state + '"></canvas>';
  const claw =
    '<svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><path d="M9 3h6v4H9zM5 7h14v5H5zM6 12v8h3v-4m9-4v8h-3v-4"/></svg>';
  const slider =
    model.effectors.length > 1
      ? `<div class="hmi-tools" role="group" aria-label="${msg.createMode.actuator}">
    <button type="button" data-effector="gripper" aria-pressed="${!hand}">${claw}${msg.ui.gripper}</button>
    <button type="button" data-effector="hand" aria-pressed="${hand}">${liteIcon('palm', 29)}Hand 2</button></div>`
      : '';
  const system = button('system', icon(41, 27) + systemTitle() + icon(29, 23), 'hmi-system');
  const controls = '<div class="hmi-controls">' + system + slider + '</div>';
  if (!task) return strip + matrix + controls;
  const session = button(
    'task',
    '<span>' +
      icon(glyph, 50) +
      '</span><strong>' +
      name +
      '</strong>' +
      '<div><em>' +
      state +
      '</em> <time></time></div>',
    'hmi-app',
    msg.createMode.currentTask,
  );
  return (
    strip +
    matrix +
    controls +
    '<div class="hmi-running">' +
    session +
    button('stop', icon(27, 36), 'hmi-end', msg.createMode.stopTask) +
    '</div>'
  );
}

export function mountRobotScreen(screen, badge, control, display, onEffector) {
  const popup = screen.parentElement;
  let changing = false;
  let current,
    lastMeta,
    lastLang,
    camera,
    preview,
    monitoring = false;
  let timers = [],
    angles = [],
    releaseList,
    scroll = 0;
  const history = [];
  const open = new Set();
  const panel = document.createElement('div');
  panel.className = 'hmi-panel';
  panel.tabIndex = -1;
  screen.append(panel);
  function resize() {
    const scale = screen.clientWidth / 480;
    if (scale) panel.style.zoom = scale;
  }
  const observer = new ResizeObserver(resize);
  observer.observe(screen);

  function monitor() {
    angles = [...panel.querySelectorAll('[data-q]')].filter((node) => !node.closest('details:not([open])'));
    const active = angles.length > 0;
    if (active !== monitoring) control({ type: 'monitor-joints', value: active });
    monitoring = active;
  }
  function release() {
    const list = panel.querySelector('.hmi-list');
    if (list) scroll = list.scrollTop;
    releaseList?.();
    releaseList = null;
    if (preview) display.preview(null);
    if (monitoring) control({ type: 'monitor-joints', value: false });
    preview = monitoring = false;
    timers = angles = [];
  }
  function refresh() {
    const stamp = timers.length && time(current.elapsed);
    for (const timer of timers) if (timer.textContent !== stamp) timer.textContent = stamp;
    for (const node of angles) {
      const value = display.qpos?.[node.dataset.q];
      if (!Number.isFinite(value)) continue;
      const reading = node.hasAttribute('data-slide')
        ? (value * 1000).toFixed(1) + ' mm'
        : value.toFixed(3) + ' rad';
      if (node.textContent !== reading) node.textContent = reading;
    }
  }
  function lockTools() {
    const disabled = changing || !canChangeEffector(current);
    for (const tool of panel.querySelectorAll('[data-effector]')) tool.disabled = disabled;
  }
  function render(previous) {
    if (!current) return;
    release();
    const { state, task } = current;
    const { meta } = display;
    const copy = msg.createMode;
    lastMeta = meta;
    lastLang = locale;
    const mounts = meta.cameraMounts ?? [];
    if (history.at(-1) === 'camera' && !mounts[camera]) history.pop();
    const page = history.at(-1) ?? 'home';
    const name =
      { agent: 'Agent', rua: 'RUA', workspace: text('工作区', 'Workspace'), teleop: copy.teleop }[task] ??
      (state === 'RUN' ? text('保持姿态', 'Holding position') : copy.idlePose);
    const glyph = { agent: 44, rua: 44, workspace: 44, teleop: 15 }[task];
    screen.dataset.page = page;
    screen.dataset.state = state;
    screen.style.setProperty('--state', colors[state]);
    screen.toggleAttribute('data-active', Boolean(task));
    if (page === 'home') {
      panel.innerHTML = home(current, meta, name, glyph);
      lockTools();
      board(panel.querySelector('canvas'), state, previous);
    } else if (page === 'system') {
      panel.innerHTML = systemList(current, meta, name, glyph);
      const list = panel.querySelector('.hmi-list');
      for (const node of list.querySelectorAll('details')) node.open = open.has(node.dataset.section);
      list.scrollTop = scroll;
      releaseList = watchList(list);
      monitor();
    } else if (page === 'camera') {
      panel.innerHTML =
        heading(cameraNames()[camera]) +
        '<canvas class="hmi-feed"></canvas><div class="hmi-views">' +
        mounts
          .map((mount, i) =>
            mount
              ? button(
                  'view-' + i,
                  [msg.common.left, msg.common.right, msg.wrist.headLabel][i],
                  i === camera ? 'selected' : '',
                )
              : '',
          )
          .join('') +
        '</div>';
      display.preview(panel.querySelector('canvas'), mounts[camera]);
      preview = true;
    } else if (page === 'task') {
      panel.innerHTML =
        heading(name) +
        '<div class="hmi-session"><span>' +
        icon(glyph, 60) +
        '</span><time></time></div>' +
        button('stop', icon(27) + text('停止', 'Stop'), 'hmi-action');
    } else if (page === 'stop') {
      panel.innerHTML =
        heading(task ? copy.stopTask : exitTitle(state)) +
        '<div class="hmi-confirm"><span>' +
        icon(27, 60) +
        '</span>' +
        name +
        '<time></time></div>' +
        button(
          'accept',
          icon(27) + (task ? copy.confirmStop : text('确认退出', 'Confirm exit')),
          'hmi-action',
        );
    }
    timers = panel.querySelectorAll('time');
    refresh();
  }
  panel.addEventListener(
    'toggle',
    (event) => {
      const node = event.target;
      if (!popup.matches(':popover-open') || !node.matches('details')) return;
      if (node.open) open.add(node.dataset.section);
      else open.delete(node.dataset.section);
      monitor();
      refresh();
    },
    true,
  );
  panel.onclick = (event) => {
    const action = event.target.closest('button');
    const id = action?.dataset.screen;
    if (action?.dataset.effector) {
      if (changing || !canChangeEffector(current) || action.getAttribute('aria-pressed') === 'true') return;
      changing = true;
      lockTools();
      onEffector(action.dataset.effector).finally(() => {
        changing = false;
        lockTools();
      });
      return;
    }
    if (!id) return;
    if (id === 'idle') return control({ type: 'idle' });
    if (id === 'accept') {
      history.pop();
      control({ type: current.task ? 'task-stop' : 'standby' });
    } else if (id === 'back') history.pop();
    else if (id.startsWith('view-')) {
      camera = Number(id.slice(5));
      if (history.at(-1) !== 'camera') history.push('camera');
    } else history.push(id);
    render();
    panel.focus({ preventScroll: true });
  };
  function homePage() {
    history.length = 0;
    open.clear();
    scroll = 0;
  }
  popup.addEventListener('beforetoggle', (event) => {
    if (event.newState === 'open') {
      homePage();
      render();
    } else release();
  });
  popup.addEventListener('toggle', () => {
    if (popup.matches(':popover-open') && !screen.hidden) {
      resize();
      panel.focus({ preventScroll: true });
    }
  });
  function reset() {
    release();
    homePage();
    current = undefined;
    if (!screen.hidden) panel.replaceChildren();
    badge.textContent = '';
    delete badge.dataset.state;
  }
  function update(value) {
    if (!value) return;
    const before = current;
    current = value;
    if (before?.state !== value.state) {
      badge.textContent = value.state;
      badge.dataset.state = value.state;
    }
    if (!popup.matches(':popover-open')) return;
    const changed =
      before?.state !== value.state || before?.task !== value.task || value.elapsed < before.elapsed;
    if (changed && history.at(-1) === 'stop') history.pop();
    if (changed && history.at(-1) === 'task') history.pop();
    if (lastMeta !== display.meta || lastLang !== locale || changed || before.hz !== value.hz) {
      render(changed ? before?.state : null);
    } else refresh();
  }
  return {
    reset,
    update,
    dispose() {
      observer.disconnect();
      release();
    },
  };
}
