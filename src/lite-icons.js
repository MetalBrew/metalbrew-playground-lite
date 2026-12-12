import Play from '@icon-park/svg/es/icons/PlayOne';

export function renderGlyph(symbol, size = 18, { theme = 'outline', strokeWidth = 2.5 } = {}) {
  return symbol({ theme, size, fill: 'currentColor', strokeWidth }).replace(/<\?xml[^>]*>/g, '');
}

export const glyph = (symbol, size) => `<span class="icon" aria-hidden="true">${renderGlyph(symbol, size, { theme: symbol === Play ? 'filled' : 'outline' })}</span>`;
