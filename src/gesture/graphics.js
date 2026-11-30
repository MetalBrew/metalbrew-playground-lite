import Cool from '@icon-park/svg/es/icons/Cool';
import Redo from '@icon-park/svg/es/icons/Redo';

export function gestureGlyph(render, size, strokeWidth = 3) {
  return `<span class="icon" aria-hidden="true">${render({ size, theme: 'outline', strokeWidth, fill: 'currentColor' }).replace(/^<\?xml[^>]*\?>/, '')}</span>`;
}

export const gestureIcon = (size) => gestureGlyph(Cool, size, 3.4);
export const gestureRefreshIcon = (size) => gestureGlyph(Redo, size, 4);
