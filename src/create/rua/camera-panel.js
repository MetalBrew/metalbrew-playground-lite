import { listPanel } from './list-panel.js';
import { CameraAvatar } from '../../ui/custom-icons.js';
import { robotAvatar } from '../../ui/robot-avatar.js';
import Camera from '@icon-park/svg/es/icons/Camera';
import { element, button } from '../../ui/controls.js';
import { locale, msg } from '../../locales/index.js';
import { runtime } from '../host.js';
import { turns } from '../storage.js';
import { setPressed } from '../../ui/choice-state.js';

export function syncPreviews(root) {
  const previews = runtime()?.cameraPreviews;
  for (const button of root.querySelectorAll('.rua-lenses [data-camera]'))
    setPressed(button, previews?.showing(button.dataset.camera));
}

export function cameraAccessPanel(header) {
  const title = msg.createMode.camera;
  const trigger = button(title, Camera, null, element('span', '', title));
  const count = element('b', 'camera-count', '0');
  trigger.append(count);
  const { panel: menu, list, title: heading } = listPanel(header, trigger, 'rua-cameras', render);
  menu.setAttribute('aria-label', title);
  let owner, nodes;
  function render(open = true) {
    const live = runtime();
    const state = live?.status();
    const robot = state?.robots?.find((r) => r.id === owner?.id);
    if (!robot || owner.backend !== state.backend || state.switching) {
      count.textContent = '0';
      return;
    }
    const cameras = nodes.access(owner.id);
    const onboard = nodes.onboard(owner.id);
    count.textContent = String(onboard.length + cameras.filter((c) => c.enabled).length);
    if (!open) return;
    heading.textContent = locale === 'zh' ? owner.id + '可访问的相机' : 'Cameras available to ' + owner.id;
    menu.setAttribute('aria-label', heading.textContent);
    list.replaceChildren();
    function row(label, details, on, change) {
      const item = element('label', 'notebook-input');
      const name = element('span', '');
      name.append(element('strong', '', label), element('small', '', details));
      const input = element('input', '');
      input.type = 'checkbox';
      input.role = 'switch';
      input.checked = on;
      input.disabled = !change;
      input.onchange = () => {
        try {
          change(input.checked);
        } catch (e) {
          input.checked = !input.checked;
          live.ui.toast(e.message);
        }
      };
      const avatar = change
        ? element('span', 'robot-avatar')
        : robotAvatar(robot.color, state.backend === 'real');
      if (change) avatar.innerHTML = CameraAvatar({ size: '100%' });
      item.append(avatar, name, input);
      list.append(item);
    }
    if (onboard.length) {
      const names = {
        right_wrist_camera: 'R',
        left_wrist_camera: 'L',
        head: locale === 'zh' ? '头部广角' : 'Wide angle',
      };
      const channels = onboard.map((key) => names[key]).join('  /  ');
      row(locale === 'zh' ? '本体相机' : 'Onboard cameras', channels, true);
    }
    for (const { id, fov, note, enabled } of cameras)
      row(
        note || id,
        [note && id, fov && fov + '°'].filter(Boolean).join('  ') ||
          (locale === 'zh' ? '环境相机' : 'External camera'),
        enabled,
        (value) => nodes.edit({ action: 'access', id, robot: owner.id, enabled: value }),
      );
  }
  const update = () => render(menu.matches(':popover-open'));
  const previews = () => syncPreviews(header.closest('.cr-chat'));

  return () => {
    const binding = turns()?.binding,
      next = runtime()?.cameraNodes;
    if (owner !== binding || nodes !== next) {
      nodes?.events.removeEventListener('change', update);
      nodes?.events.removeEventListener('preview', previews);
      if (menu.matches(':popover-open')) menu.hidePopover();
      owner = binding;
      nodes = next;
      if (owner) {
        nodes?.events.addEventListener('change', update);
        nodes?.events.addEventListener('preview', previews);
      }
    }
    trigger.hidden = !binding || !nodes;
    if (!trigger.hidden) render(false);
  };
}
