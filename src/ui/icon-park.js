const base = import.meta.env.BASE_URL + 'icons/';
export const iconURL = (name) => base + name + '.svg';

export function mountIcons(root) {
  for (const node of root.querySelectorAll('i[data-icon]')) {
    const name = node.dataset.icon;
    if (!/^[A-Z]\w*$/.test(name)) continue;
    node.setAttribute('aria-hidden', 'true');
    node.style.mask = 'url("' + iconURL(name) + '") center / contain no-repeat';
  }
}

export async function readIcon(file) {
  if (!/^(?:index\.txt|[A-Z]\w*\.svg)$/.test(file)) throw Error('Invalid icon file');
  const response = await fetch(base + file);
  if (!response.ok || response.headers.get('Content-Type')?.includes('text/html'))
    throw Error('Missing icon ' + file);
  return response.text();
}
