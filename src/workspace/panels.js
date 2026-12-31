export function workspacePanels(config, read) {
  const panels = config.panels === undefined ? [] : config.panels;
  if (!Array.isArray(panels)) throw Error('Expected a panels array');
  const paths = new Set();
  for (const panel of panels) {
    const { path, title } = panel ?? {};
    if (
      typeof path !== 'string' ||
      !path.startsWith('panels/') ||
      !/\.html?$/i.test(path) ||
      /[\\?#:\x00-\x1f]/.test(path) ||
      path.split('/').some((part) => !part || part === '.' || part === '..') ||
      paths.has(path)
    )
      throw Error('Invalid or duplicate panel path · ' + path);
    const label = (v) => typeof v === 'string' && v.trim();
    if (!label(title) && !(label(title?.zh) && label(title?.en)))
      throw Error('Missing panel title · ' + path);
    paths.add(path);
    if (read && !label(read(path))) throw Error('Missing panel · ' + path);
  }
  return panels;
}
