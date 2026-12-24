export function renderGlyph(symbol, size = 18, options = {}) {
  return symbol({ theme: 'outline', strokeWidth: 2.5, ...options, size, fill: 'currentColor' }).replace(
    /^<\?xml[^>]*>/,
    '',
  );
}

export const iconURL = (file) => import.meta.env.BASE_URL + 'icons/' + file;

export function mountIcons(root) {
  for (const node of root.querySelectorAll('i[data-icon]')) {
    const name = node.dataset.icon;
    if (!/^[A-Z]\w*$/.test(name)) continue;
    node.setAttribute('aria-hidden', 'true');
    node.style.mask = 'url("' + iconURL(name + '.svg') + '") center / contain no-repeat';
  }
}

export async function readIcon(file) {
  if (!/^(?:index\.txt|[A-Z]\w*\.svg)$/.test(file)) throw Error('Invalid icon file');
  const response = await fetch(iconURL(file));
  if (!response.ok || response.headers.get('Content-Type')?.includes('text/html'))
    throw Error('Missing icon ' + file);
  return response.text();
}
