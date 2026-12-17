import Cool from '@icon-park/svg/es/icons/Cool';
import { renderGlyph } from '../ui/lite-icons.js';

export function gestureGlyph(render, size, strokeWidth = 3) {
  return `<span class="icon" aria-hidden="true">${renderGlyph(render, size, { strokeWidth })}</span>`;
}

export const gestureIcon = (size, strokeWidth = 3.4) => gestureGlyph(Cool, size, strokeWidth);
