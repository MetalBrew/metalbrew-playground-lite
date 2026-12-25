import { RobotAvatar } from './custom-icons.js';
import { renderGlyph } from './icon-park.js';
import { element } from './controls.js';

export function robotAvatar(color, real = false, empty = false) {
  const icon = element('span', empty ? 'robot-avatar empty' : 'robot-avatar');
  icon.style.color = color;
  icon.innerHTML = renderGlyph(RobotAvatar, '100%', { real, empty });
  return icon;
}
