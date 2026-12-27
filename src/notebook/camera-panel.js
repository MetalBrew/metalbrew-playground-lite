import Camera from '@icon-park/svg/es/icons/Camera';
import Plus from '@icon-park/svg/es/icons/Plus';
import Down from '@icon-park/svg/es/icons/Down';
import { toggleField } from '../ui/toggle-field.js';
import { cameraSprites } from './camera-sprites.js';
import { Matrix4 } from 'three';
import { cameraOrientation } from '../workspace/observation.js';
import { realCameras } from '../sim2real/camera-nodes.js';
import { positionButton } from './placement.js';
import Edit from '@icon-park/svg/es/icons/Edit';
import Close from '@icon-park/svg/es/icons/Close';
import Delete from '@icon-park/svg/es/icons/Delete';
import { connectButton } from './layout.js';
import Check from '@icon-park/svg/es/icons/Check';
import { disconnectButton } from '../ui/disconnect.js';
import { button, element, attachPopover, rangeDetent } from '../ui/controls.js';
import { defaultCameraFov, overhead } from '../workspace/cameras.js';
import { setPressed } from '../ui/choice-state.js';
import { locale, msg } from '../locales/index.js';
import { robotAvatar } from '../ui/robot-avatar.js';
import { lensName, cameraInfo } from '../ui/camera-info.js';
import './camera-panel.css';

const t = (zh, en) => (locale === 'zh' ? zh : en);
const basis = new Matrix4().makeRotationX(-Math.PI / 2);
function environmentMount({ position, target, fov }) {
  const matrix = cameraOrientation(position, target).setPosition(...position).premultiply(basis);
  return { matrix, fov };
}
export function cameraPanel({
  menu,
  nodes,
  stage,
  wristCameras,
  ui,
  mode,
  selected,
  robots,
  count,
  connect,
  placeCamera,
}) {
  const markers = cameraSprites(stage, wristCameras, placeCamera);
  const heads = new Map();
  let known = new Set(nodes.list('real').map((node) => node.id));
  const items = element('div', 'nb-robot-list'),
    error = element('p', ''),
    actions = element('footer', '');
  let cancelEdit,
    previewingAngle = false;
  function resetAngle() {
    if (!previewingAngle) return;
    previewingAngle = false;
    previewPose(null);
  }
  function previewPose(value, placement = true) {
    wristCameras.previewPose(value && { id: value.id, ...environmentMount(value) });
    markers.preview(value, placement);
  }
  const addLabel = t('添加相机', 'Add camera');
  const create = button(
    addLabel,
    Plus,
    () => {
      const existing = nodes.list('sim');
      let number = 1;
      while (existing.some((camera) => camera.id === 'Camera' + number)) number++;
      const { x, y, z } = stage.controls.target;
      const target = [x, -z, y].map((n) => +n.toFixed(3));
      const angle = ((number - 1) * Math.PI) / 4;
      const position = [x + 0.5 * Math.sin(angle), -z - 0.5 * Math.cos(angle), y + 0.35];
      edit(null, {
        id: 'Camera' + number,
        position: position.map((n) => +n.toFixed(3)),
        target,
        fov: defaultCameraFov,
      });
    },
    addLabel,
  );
  create.classList.add('nb-add');
  actions.append(create);
  if (connect) actions.append(connectButton(menu, connect));
  error.role = 'alert';
  const layout = element('section', 'nb-layout');
  layout.append(items, actions, error);
  menu.append(layout);
  menu.addEventListener('beforetoggle', (event) => {
    if (event.newState === 'open') cancelEdit?.();
    else resetAngle();
  });
  function preview(id) {
    wristCameras.toggleSource(id);
  }
  function sync() {
    nodes.events.dispatchEvent(new Event('preview'));
    markers.sync();
    for (const head of heads.values()) {
      const open = head.ids.filter(wristCameras.showing);
      setPressed(head.toggle, open.length > 0);
      for (const input of head.inputs) input.checked = open.includes(input.value);
    }
    for (const button of items.querySelectorAll('[data-camera]')) {
      const open = wristCameras.showing(button.dataset.camera);
      setPressed(button, open);
      if (!button.closest('.camera-robot')) button.parentElement.dataset.active = String(open);
    }
  }
  function heading(text) {
    const h = element('h3', '', text);
    items.append(h);
  }
  function row(backend, cls = '') {
    const item = element('div', 'nb-robot-row ' + cls);
    item.dataset.backend = backend;
    item.inert = backend !== mode();
    items.append(item);
    return item;
  }
  function refresh() {
    if (cancelEdit) ui.animateLayout([items], renderRows);
    else renderRows();
  }
  function renderRows() {
    resetAngle();
    cancelEdit = null;
    actions.inert = false;
    error.textContent = '';
    heads.clear();
    const physical = mode() === 'real';
    create.hidden = physical;
    actions.hidden = physical && !connect;
    items.replaceChildren();
    const modes = [mode(), physical ? 'sim' : 'real'];
    const external = physical ? realCameras() : nodes.list(mode());
    const sources = new Map();
    const primary = [];
    function source(id, info, mount) {
      sources.set(id, {
        ...info,
        backend: mode(),
        mount: mount ?? {
          stream: (canvas, painted) =>
            nodes.stream(
              id,
              canvas,
              (e) => {
                wristCameras.toggleSource(id, false);
                ui.toast(e.message);
              },
              painted,
            ),
        },
      });
    }
    heading(msg.createMode.robot);
    if (!modes.some((backend) => robots(backend).length))
      items.append(element('small', 'camera-empty', msg.createMode.noRobot));
    for (const backend of modes) {
      const mounted = nodes.previews(backend);
      for (const robot of robots(backend)) {
        const item = row(backend, 'camera-robot');
        const identity = element('strong', '');
        identity.append(
          element('bdi', '', robot.id),
          element('span', backend + '-badge', backend.toUpperCase()),
        );
        const sensors = mounted.filter((c) => c.robot === robot.id);
        const defaults = [];
        const open = button(robot.id, null, () => {
          wristCameras.groupSources(defaults);
          menu.hidePopover();
        });
        open.replaceChildren(robotAvatar(robot.color, backend === 'real'), identity);
        open.disabled = !sensors.length;
        item.append(open);
        const labels = ['L', 'R', t('头部', 'Head')];
        const sides = new Set();
        for (const camera of sensors) {
          const { side, id, lens } = camera;
          const mount = robot.headMounts?.[lens] ?? robot.cameraMounts?.[side];
          if (!item.inert) {
            const fov = backend === 'sim' && mount?.fisheye ? (mount.fisheye * 180) / Math.PI : mount?.fov;
            source(id, { label: lensName(lens), device: robot.id, robot, side, fov }, mount);
          }
          if (sides.has(side)) continue;
          sides.add(side);
          defaults.push(id);
          if (!item.inert && robot.id === selected()) primary[side] = id;
          const toggle = button(robot.id + ' ' + labels[side], Camera, () => preview(id), labels[side]);
          toggle.dataset.wristCameraSide = side;
          if (item.inert) {
            item.append(toggle);
            continue;
          }
          if (side !== 2 || camera.lenses.length === 1) {
            toggle.dataset.camera = id;
            item.append(toggle);
            continue;
          }
          const split = element('div', 'camera-head');
          const trigger = button(t('头部镜头', 'Head lenses'), Down);
          const choices = element('div', 'cr-popover is-positioned camera-lenses');
          choices.setAttribute('aria-label', trigger.title);
          const lenses = sensors.filter((c) => c.side === 2);
          const ids = lenses.map((c) => c.id);
          choices.innerHTML = lenses.map((c) => toggleField('lens', lensName(c.lens))).join('');
          const inputs = [...choices.querySelectorAll('input')];
          heads.set(robot.id, { ids, inputs, toggle });
          toggle.onclick = () => {
            const open = ids.filter(wristCameras.showing);
            if (open.length) open.forEach((key) => wristCameras.toggleSource(key, false));
            else wristCameras.selectSource(id);
          };
          inputs.forEach((input, i) => {
            input.value = ids[i];
            input.onchange = () => {
              if (!input.checked) wristCameras.toggleSource(input.value, false);
              else {
                const selected = ids.filter((key) => key === input.value || wristCameras.showing(key));
                wristCameras.groupSources(selected);
                wristCameras.selectSource(input.value);
              }
            };
          });
          split.append(toggle, trigger, choices);
          item.append(split);
          attachPopover(trigger, choices, sync);
        }
      }
    }
    heading(msg.createMode.camera);
    const other = nodes.list(modes[1]);
    if (!external.length && !other.length)
      items.append(element('small', 'camera-empty', t('暂无外部相机', 'No external cameras')));
    for (const backend of modes) {
      for (const node of backend === mode() ? external : other) {
        const { id, note, label, fov, nodeName } = node;
        const item = row(backend);
        const display = note || label || id;
        const data = { label: display, device: nodeName ?? t('仿真场景', 'Simulation'), backend, fov };
        if (!item.inert) source(id, data, physical ? node : environmentMount(node));
        const info = cameraInfo(data);
        const name = info.querySelector('bdi');
        const identity = element('strong', '');
        name.replaceWith(identity);
        identity.append(name, element('span', backend + '-badge', backend.toUpperCase()));
        info.querySelector('.camera-mode').remove();
        const subtitle = info.querySelector('small');
        const degrees =
          info.querySelector('.camera-fov') ?? element('span', 'camera-fov', t('视场角未知', 'FOV unknown'));
        subtitle.replaceChildren(degrees, element('bdi', '', data.device));
        const show = button(display, null, () => preview(id), info);
        if (!item.inert) show.dataset.camera = id;
        const modify = button(t('编辑', 'Edit'), Edit, () => edit(item, node));
        const drop = () => nodes.edit({ action: 'remove', id });
        const remove =
          backend === 'real' ? disconnectButton(drop, display) : button(msg.createMode.delete, Delete, drop);
        item.append(show, modify, remove);
      }
    }
    count.textContent = String(external.length + nodes.mounted(mode()).length);
    markers.setCameras(physical ? [] : external);
    wristCameras.setSources(mode(), sources, primary, menu, sync);
    if (physical) {
      const ids = external.map((node) => node.id);
      const added = ids.filter((id) => !known.has(id));
      known = new Set(ids);
      if (added.length) wristCameras.groupSources(added);
    }
  }
  function edit(item, data) {
    const physical = mode() === 'real';
    const form = element('form', 'nb-robot-row camera-editor');
    const fields = element('div', 'nb-identity');
    function field(label, value, type = 'text') {
      const row = element('label', '', label);
      const input = element('input', '');
      input.type = type;
      input.value = value ?? '';
      row.htmlFor = input.id = 'camera-field-' + fields.childElementCount;
      fields.append(row, input);
      return input;
    }
    const save = button(t('保存', 'Save'), Check);
    save.type = 'submit';
    save.classList.add('primary');
    const avatar = cameraInfo({ label: data.id }).querySelector('.robot-avatar');
    cancelEdit = () => {
      resetAngle();
      ui.animateLayout([items], () => {
        if (item) form.replaceWith(item);
        else form.remove();
        for (const row of items.children) row.inert = !!row.dataset.backend && row.dataset.backend !== mode();
      });
      actions.inert = false;
      error.textContent = '';
      cancelEdit = null;
    };
    form.append(avatar, fields, button(msg.createMode.cancel, Close, cancelEdit), save);
    form.onkeydown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelEdit();
      }
    };
    function saveCamera() {
      const name = id.value.trim();
      const values = { note: note.value.trim(), fov: fov.value ? fov.valueAsNumber : undefined };
      try {
        if (!item) nodes.edit({ ...data, ...values, action: 'add', id: name });
        else nodes.edit({ ...values, action: 'edit', id: data.id, name: physical ? undefined : name });
        return { ...data, ...values, id: name };
      } catch (e) {
        error.textContent = e.message;
      }
    }
    form.onsubmit = (event) => {
      event.preventDefault();
      saveCamera();
    };
    const id = field('ID', data.id);
    id.required = true;
    id.disabled = physical;
    const note = field(physical ? t('名称', 'Name') : t('备注', 'Note'), data.note);
    note.placeholder = note.title = (physical && data.label) || msg.camera.notePlaceholder;
    const label = t('视场角', 'FOV');
    const fov = field(label, data.fov, 'number');
    fov.min = 1;
    fov.max = 179;
    fov.required = !physical;
    fov.step = 'any';
    const angle = element('div', 'camera-angle');
    const slider = element('input', '');
    slider.type = 'range';
    slider.min = fov.min;
    slider.max = fov.max;
    slider.step = '0.1';
    slider.setAttribute('aria-label', label);
    const initial = !physical && data.id === overhead.id ? overhead.fov : defaultCameraFov;
    const snapAngle = rangeDetent(slider, initial, 3);
    slider.title = t('默认', 'Default') + ' ' + initial + '°';
    fov.replaceWith(angle);
    angle.append(slider, fov, element('span', '', '°'));
    function syncAngle() {
      if (!fov.validity.valid) return;
      slider.value = fov.value || initial;
      slider.setAttribute('aria-valuetext', fov.value ? fov.value + '°' : t('未知', 'Unknown'));
      if (!physical && item && wristCameras.showing(data.id)) {
        previewingAngle = true;
        previewPose({ ...data, fov: fov.valueAsNumber }, false);
      }
    }
    slider.oninput = () => {
      if (slider.matches(':active')) snapAngle();
      fov.value = slider.value;
      syncAngle();
    };
    fov.oninput = syncAngle;
    syncAngle();
    if (!physical)
      fields.append(
        positionButton(() => {
          if (!form.reportValidity()) return;
          const changed =
            !item || id.value !== data.id || note.value !== data.note || fov.valueAsNumber !== data.fov;
          const camera = changed ? saveCamera() : data;
          if (!camera) return;
          menu.hidePopover();
          placeCamera(camera);
        }),
      );
    ui.animateLayout([items], () => (item ? item.replaceWith(form) : items.append(form)));
    for (const row of items.children) row.inert = row !== form;
    actions.inert = true;
    (physical ? note : id).focus({ preventScroll: true });
    if (physical) note.select();
    else if (!item) id.select();
    form.scrollIntoView({ block: 'nearest' });
  }
  return {
    refresh,
    previewPose,
    dispose() {
      markers.dispose();
    },
  };
}
