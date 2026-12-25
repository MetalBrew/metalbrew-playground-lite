import { locale } from '../locales/index.js';
import { CameraAvatar } from './custom-icons.js';
import { element } from './controls.js';
import { robotAvatar } from './robot-avatar.js';
import './camera-info.css';

export function lensName(name) {
  const key = name.split('/').at(-1);
  const names = {
    left_wrist_camera: ['左腕', 'Left wrist'],
    right_wrist_camera: ['右腕', 'Right wrist'],
    head_camera: ['头部广角', 'Wide angle'],
    head_left_camera: ['头部左目', 'Left eye'],
    head_right_camera: ['头部右目', 'Right eye'],
    head: ['头部', 'Head'],
  };
  return names[key]?.[locale === 'zh' ? 0 : 1] ?? key;
}

export function cameraInfo({ label, device, robot, backend = 'sim', fov, badge = backend.toUpperCase() }) {
  const info = element('div', 'camera-info');
  info.dataset.backend = backend;
  const real = backend === 'real';
  const avatar = robot ? robotAvatar(robot.color, real) : element('span', 'robot-avatar');
  if (!robot) avatar.innerHTML = CameraAvatar({ size: '100%' });
  const text = element('div', 'camera-identity');
  text.append(element('bdi', '', label));
  if (device) text.append(element('small', '', device));
  info.append(avatar, text);
  if (fov) info.append(element('span', 'camera-fov', Number(fov.toFixed(1)) + '°'));
  info.append(element('span', 'camera-mode', badge));
  info.title = [label, device, fov && Number(fov.toFixed(1)) + '°', badge].filter(Boolean).join('\n');
  return info;
}

export function cameraGroupTitle(sources) {
  const zh = locale === 'zh';
  const first = sources[0];
  const robots = sources.every((s) => s?.robot);
  const single = robots && sources.every((s) => s.robot.id === first.robot.id);
  const scene = sources.every((s) => s && !s.robot && s.device);
  const title = element('span', 'camera-group-name');
  let name = zh ? '相机组' : 'Camera group';
  if (robots) {
    title.append(robotAvatar(single ? first.robot.color : undefined, first.backend === 'real'));
    if (single) {
      title.classList.add('camera-specific');
      if (sources.every((s) => s.side === 2)) name = zh ? '头部相机组' : 'Head cameras';
      else if (sources.every((s) => s.side !== 2)) name = zh ? '腕部相机组' : 'Wrist cameras';
      name = first.robot.id + ' ' + name;
    } else name = zh ? '机器人相机组' : 'Robot cameras';
  } else if (scene) {
    const avatar = element('span', 'robot-avatar');
    avatar.innerHTML = CameraAvatar({ size: '100%' });
    title.append(avatar);
    name = zh ? '场景相机组' : 'Scene cameras';
  }
  title.title = name;
  title.append(element('bdi', '', name));
  return title;
}
