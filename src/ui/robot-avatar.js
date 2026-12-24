import { RobotAvatar } from './custom-icons.js';
import { renderGlyph } from './icon-park.js';
import { element } from './controls.js';

export function robotAvatar(color, real = false) {
  const icon = element('span', 'robot-avatar');
  icon.style.color = color;
  icon.innerHTML = renderGlyph(RobotAvatar, '100%', { real });
  return icon;
}
