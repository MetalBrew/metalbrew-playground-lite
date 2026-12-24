import Cool from '@icon-park/svg/es/icons/Cool';
import { glyph } from '../ui/lite-icons.js';

export function gestureGlyph(render, size, strokeWidth = 3) {
  return glyph(render, size, { strokeWidth });
}

export const gestureIcon = (size, strokeWidth = 3.4) => gestureGlyph(Cool, size, strokeWidth);
