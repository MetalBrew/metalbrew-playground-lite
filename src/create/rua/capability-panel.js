import Refresh from '@icon-park/svg/es/icons/Refresh';
import SettingConfig from '@icon-park/svg/es/icons/SettingConfig';
import Video from '@icon-park/svg/es/icons/Video';
import Camera from '@icon-park/svg/es/icons/Camera';
import Cube from '@icon-park/svg/es/icons/Cube';
import Left from '@icon-park/svg/es/icons/Left';
import Right from '@icon-park/svg/es/icons/Right';
import Connection from '@icon-park/svg/es/icons/Connection';
import Detection from '@icon-park/svg/es/icons/Detection';
import PreviewOpen from '@icon-park/svg/es/icons/PreviewOpen';
import Peoples from '@icon-park/svg/es/icons/Peoples';
import { msg } from '../../locales/index.js';
import { element, button } from '../../ui/controls.js';
import { ikPicker, updateIK } from '../../ui/ik-picker.js';
import { setPressed } from '../../ui/choice-state.js';
import { renderGlyph } from '../../ui/lite-icons.js';
import { switchInput, toggleField } from '../../ui/toggle-field.js';
import { updateKeyedList } from '../../ui/list.js';
import { lensName } from '../../ui/camera-info.js';
import { cameraSide } from '../../workspace/cameras.js';
import { sceneManifest } from '../../workspace/scene.js';
import {
  recordingSelected,
  rememberCapabilities,
  ruaCapabilities,
  validateCapabilities,
} from '../../workspace/rua-capabilities.js';
import { runtime } from '../host.js';
import { syncTeam, turns } from '../storage.js';
import { listPanel } from './list-panel.js';
import './capability-panel.css';

export function syncPreviews(root) {
  const previews = runtime()?.cameraPreviews;
  for (const button of root.querySelectorAll('.rua-lenses [data-camera]'))
    setPressed(button, previews?.showing(button.dataset.camera));
}

export function capabilityPanel(header) {
  const trigger = button(
    msg.createMode.capabilities,
    SettingConfig,
    null,
    element('span', '', msg.createMode.capabilities),
  );
  trigger.classList.add('rua-cap-trigger');
  const { panel, list, title, bar } = listPanel(header, trigger, 'rua-capabilities', () => navigate('main'));
  const back = button(msg.createMode.capBack, Left, () => navigate('main'));
  bar.prepend(back);
  const count = element('small', 'rua-cap-count');
  title.after(count);
  const inspector = element('div', 'rua-cad-inspector');
  const stage = element('div', 'rua-cad-stage');
  const preview = element('div', 'rua-cad-preview');
  const modelName = element('strong', '');
  const reset = button(msg.createMode.capReset, Refresh, () => viewer?.reset());
  stage.append(preview, modelName, reset);
  const description = element('label', 'rua-cad-description', msg.createMode.capDescription);
  const field = element('textarea', '');
  description.append(element('small', '', msg.createMode.capShared), field);
  inspector.append(stage, description);
  list.parentNode.before(inspector);
  const rows = new Map();
  let owner,
    nodes,
    page,
    selected,
    viewer,
    revision = 0;
  const open = () => panel.matches(':popover-open');
  const previews = () => syncPreviews(header.closest('.cr-chat'));
  function save(change) {
    const live = runtime();
    try {
      if (owner !== turns()?.binding || live.cameraNodes !== nodes)
        throw Error(msg.createMode.ruaUnavailable);
      const { project, entry } = live;
      const config = JSON.parse(project.files.get(sceneManifest));
      const caps = (config.ruaCapabilities ??= {});
      const options = { ...caps[owner.id] };
      change(options, config);
      if (Object.keys(options).length) caps[owner.id] = options;
      if (!Object.keys(caps).length) delete config.ruaCapabilities;
      validateCapabilities(config);
      project.write(sceneManifest, JSON.stringify(config, null, 2), 'user');
      entry.config = { ...entry.config, ruaCapabilities: config.ruaCapabilities, models: config.models };
      syncTeam(project.id, entry.config);
      rememberCapabilities(project, config);
      update();
    } catch (error) {
      live?.ui.toast(error.message);
      update();
    }
  }
  function position() {
    if (!open()) return;
    const rect = trigger.getBoundingClientRect();
    const below = innerHeight - rect.bottom - 12;
    const above = rect.top - 12;
    const space = Math.max(above, below);
    panel.style.setProperty('--cap-space', Math.max(space, 300) + 'px');
    const height = panel.offsetHeight;
    const top = below >= height || below >= above ? rect.bottom + 4 : rect.top - height - 4;
    panel.style.left =
      Math.max(8, Math.min(innerWidth - panel.offsetWidth - 8, rect.right - panel.offsetWidth)) + 'px';
    panel.style.top = Math.max(8, Math.min(innerHeight - height - 8, top)) + 'px';
    trigger.style.visibility = height > space ? 'hidden' : '';
  }
  const resize = new ResizeObserver(position);
  function release() {
    revision++;
    viewer?.dispose();
    viewer = selected = null;
    preview.replaceChildren();
  }
  panel.addEventListener('toggle', () => {
    if (open()) {
      position();
      resize.observe(panel);
      window.addEventListener('resize', position);
    } else {
      trigger.style.visibility = '';
      resize.disconnect();
      window.removeEventListener('resize', position);
      release();
    }
  });
  async function showModel(id) {
    const version = ++revision;
    selected = id;
    modelName.textContent = id;
    reset.disabled = true;
    const t = msg.createMode;
    const status = element('span', '', t.capLoading);
    preview.replaceChildren(status);
    try {
      const [{ modelViewer }, mesh] = await Promise.all([
        import('./model-viewer.js'),
        runtime().vision.preview(id),
      ]);
      if (revision !== version) return;
      viewer ??= modelViewer(preview);
      viewer.show(mesh, id);
      reset.disabled = false;
    } catch {
      if (revision === version) preview.replaceChildren(button(t.capRetry, null, () => showModel(id)));
    }
  }
  function navigate(next) {
    const prior = page;
    release();
    page = panel.dataset.page = next;
    back.hidden = next === 'main';
    inspector.hidden = next !== 'cad';
    list.scrollTop = 0;
    render();
    position();
    if (open()) (back.hidden ? rows.get(prior)?.querySelector('button') : back)?.focus();
  }
  function update() {
    if (open()) render();
  }
  function render() {
    const live = runtime();
    const state = live.status();
    const robot = state.robots.find((r) => r.id === owner.id);
    if (!robot || state.switching || state.backend !== owner.backend) return panel.hidePopover();
    const t = msg.createMode;
    const options = ruaCapabilities(state.config, owner.id);
    const models = Object.entries(state.config.models ?? {});
    const mounted = nodes.mounted().filter((c) => c.robot === owner.id);
    const external = nodes.access(owner.id);
    const channels =
      nodes.onboard(owner.id, options).length + external.filter((c) => c.enabled && c.available).length;
    const enabled = models.filter(([id]) => options.models?.[id] !== false).length;
    title.textContent = {
      main: t.capOwner(owner.id),
      camera: t.capCamera,
      cad: t.capCAD,
    }[page];
    count.textContent =
      page === 'cad' && models.length ? (options.cad ? t.capModelCount(enabled) : t.capCADOff) : '';
    panel.setAttribute('aria-label', title.textContent);
    list.setAttribute('aria-label', page === 'cad' ? t.capModels : title.textContent);
    const items = [];
    function feature(key, icon, label, detail, more = false) {
      items.push({
        key,
        icon,
        label,
        detail,
        checked: options[key],
        action: more ? () => navigate(key) : null,
        change: (on) => save((opts) => (opts[key] = on)),
      });
    }
    if (page === 'main') {
      items.push({
        key: 'camera',
        icon: Camera,
        label: t.capCamera,
        detail: channels ? t.capCameraCount(channels) : t.capNeedCamera,
        action: () => navigate('camera'),
      });
      items.push({
        key: 'ik',
        label: 'IK',
        icon: Connection,
        ik: options.ik,
        select: (mode) => save((opts) => (opts.ik = mode)),
      });
      feature(
        'cad',
        Cube,
        t.capCAD,
        !models.length ? t.capEmpty : options.cad ? t.capModelCount(enabled) : t.capModels,
        true,
      );
      feature('gripDetection', Detection, t.capGrip);
      feature('autoObserve', PreviewOpen, t.capAuto, t.capAutoHint);
      if (state.robots.length > 1) feature('team', Peoples, t.capTeam, t.capTeamHint);
      const labels = { gripper: t.capGripper, wuji_hand2: t.capHand };
      const tools = new Map();
      for (const [side, name] of [
        ['left', t.capLeft],
        ['right', t.capRight],
      ]) {
        const label = labels[robot.tools[side]];
        if (label) tools.set(label, [...(tools.get(label) ?? []), name]);
      }
      if (!tools.size) tools.set(t.capNone, []);
      items.push({ key: 'tools', label: t.capTools, tools });
      items.push({ key: 'next', detail: t.capNext });
    } else if (page === 'camera') {
      feature('recording', Video, t.capRecording, t.capRecordingHint);
      function camera(row) {
        items.push({
          ...row,
          record: recordingSelected(options, row.key, owner.backend),
          recording: options.recording,
          setRecord: (on) => save((opts) => ((opts.recordCameras ??= {})[row.key] = on)),
        });
      }
      for (const { key, lens, depth } of mounted) {
        const cam = cameraSide(key);
        const settings = options.cameras?.[cam] ?? {};
        const change = (field, value) =>
          save((opts) => {
            const cameras = (opts.cameras ??= {});
            cameras[cam] = { ...cameras[cam], [field]: value };
            if (
              field === 'enabled' &&
              !value &&
              !nodes.onboard(owner.id, opts).length &&
              !nodes.visible(owner.id).length
            )
              throw Error(t.capNeedCamera);
          });
        camera({
          key: cam,
          label: lensName(lens),
          detail: t.capOnboard,
          checked: settings.enabled !== false,
          change: (on) => change('enabled', on),
          depth: depth ? settings.depth !== false : undefined,
          setDepth: (on) => change('depth', on),
        });
      }
      for (const { id, note, fov, enabled, available } of external) {
        camera({
          key: 'external/' + id,
          label: note || id,
          detail: [t.capExternal, note && id, fov && fov + '°'].filter(Boolean).join(' '),
          available,
          checked: enabled,
          change(on) {
            try {
              nodes.edit({ action: 'access', id, robot: owner.id, enabled: on });
              if (owner.backend === 'sim') rememberCapabilities(live.project, live.entry.config);
            } catch (error) {
              live.ui.toast(error.message);
              update();
            }
          },
        });
      }
      if (channels === 1)
        items.find((row) => row.setRecord && row.checked && row.available !== false).locked = true;
      if (channels < 2)
        items.push({ key: 'next', detail: items.length > 1 ? t.capNeedCamera : t.capNoCamera });
    } else {
      if (!models.length) {
        inspector.hidden = true;
        items.push({ key: 'empty', detail: t.capEmpty });
      } else {
        inspector.hidden = false;
        if (!models.some(([id]) => id === selected)) void showModel(models[0][0]);
        const model = selected;
        if (field !== document.activeElement || field.dataset.model !== model)
          field.value = state.config.models[model].description ?? '';
        field.dataset.model = model;
        field.onchange = () => save((_, config) => (config.models[model].description = field.value));
      }
      for (const [id, spec] of models) {
        items.push({
          key: 'model/' + id,
          label: id,
          checked: options.models?.[id] !== false,
          detail: spec.description,
          selected: id === selected,
          action() {
            if (selected !== id) {
              void showModel(id);
              update();
            }
          },
          change: (on) => save((opts) => ((opts.models ??= {})[id] = on)),
        });
      }
    }
    updateKeyedList(list, rows, items, (item) => item.key, renderRow);
  }
  return () => {
    const binding = turns()?.binding,
      next = runtime()?.cameraNodes;
    if (owner !== binding || nodes !== next) {
      nodes?.events.removeEventListener('change', update);
      nodes?.events.removeEventListener('preview', previews);
      if (open()) panel.hidePopover();
      owner = binding;
      nodes = next;
      if (owner) {
        nodes?.events.addEventListener('change', update);
        nodes?.events.addEventListener('preview', previews);
      }
    }
    trigger.hidden = !binding || !nodes;
    update();
  };
}

function renderRow(item, previous) {
  const row = previous ?? element('div', 'rua-cap-row');
  const { key, icon, label, detail, action, change, selected } = item;
  if (!previous) {
    row.dataset.key = key;
    const text = element('span', '');
    text.append(element('b', ''), element('small', ''));
    const name = action ? button(label, icon, null, text) : element('div', '');
    name.classList.add('rua-cap-name');
    if (!action) {
      if (icon) name.innerHTML = renderGlyph(icon, 18);
      name.append(text);
    } else if (selected === undefined) name.insertAdjacentHTML('beforeend', renderGlyph(Right, 16));
    row.append(name);
    if (item.ik) row.append(ikPicker(true));
    if (change) {
      const control = element('label', 'rua-switch');
      control.innerHTML = switchInput('enabled', false);
      row.append(control);
      if (!action) name.onclick = () => control.querySelector('input').click();
    }
  }
  const name = row.firstChild;
  name.querySelector('b').textContent = label ?? '';
  name.querySelector('small').textContent = detail ?? '';
  if (item.ik) updateIK(row.lastChild, item.ik, item.select);
  if (item.tools) {
    const tags = Array.from(item.tools, ([tool, sides]) => {
      const tag = element('span', 'rua-tool-tag', tool);
      tag.title = sides.join(' ');
      tag.setAttribute('aria-label', tag.title + ' ' + tool);
      return tag;
    });
    row.replaceChildren(name, ...tags);
  }
  if (action) name.onclick = action;
  if (selected !== undefined) setPressed(name, selected);
  if (change) {
    const input = row.querySelector('[name=enabled]');
    input.setAttribute('aria-label', label);
    input.checked = item.checked;
    input.disabled = !!item.locked;
    input.onchange = () => change(input.checked);
  }
  if (item.setRecord) {
    function option(field, title, checked, disabled, set) {
      let input = row.querySelector('[name=' + field + ']');
      if (checked === undefined) return input?.closest('label').remove();
      if (!input) {
        row.lastElementChild.insertAdjacentHTML('beforebegin', toggleField(field, title));
        input = row.querySelector('[name=' + field + ']');
      }
      input.setAttribute('aria-label', label + ' ' + title);
      input.checked = checked;
      input.disabled = disabled;
      input.onchange = () => set(input.checked);
    }
    option('depth', msg.createMode.capDepth, item.depth, !item.checked, item.setDepth);
    option('record', msg.createMode.capRecord, item.record, !item.checked || !item.recording, item.setRecord);
  }
  return row;
}
