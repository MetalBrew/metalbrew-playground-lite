import seed from '../library.json';
import { locale } from '../../../locales/index.js';

const json = (value) => JSON.stringify(value, null, 2);
export function libraryBase() {
  const files = new Map();
  for (const [key, { presets, ...config }] of Object.entries(seed)) {
    const root = 'actions/' + key + '/';
    files.set(root + 'category.json', json(config));
    for (const id of presets) files.set(root + id + '/preset.json', json({ id }));
  }
  return files;
}

function configAt(files, path) {
  try {
    return JSON.parse(files.get(path)) ?? {};
  } catch {
    return {};
  }
}

export function libraryLabel(files, path, examples) {
  if (!/^actions\/[^/]+(?:\/[^/]+)?$/.test(path)) return;
  const category = path.split('/').length === 2;
  const { name } = configAt(files, path + (category ? '/category.json' : '/metadata.json'));
  const title = typeof name === 'string' ? name : name?.[locale];
  if (typeof title === 'string' && title.trim()) return title;
  const id = path.split('/').at(-1);
  if (files.has(path + '/preset.json')) return examples?.find((row) => row.id === id)?.metadata.name ?? id;
  return id;
}

// Derive the live catalog from directory entries, including empty user folders.
export function categories(files) {
  const groups = new Map();
  for (const [path, value] of files) {
    const [root, key, id, file, extra] = path.split('/');
    if (root !== 'actions' || !key || (!id && value !== null)) continue;
    if (!groups.has(key)) {
      const dir = root + '/' + key;
      const config = configAt(files, dir + '/category.json');
      groups.set(key, {
        dir,
        title: libraryLabel(files, dir),
        order: Number.isFinite(config.order) ? config.order : Infinity,
        expanded: config.expanded === true,
        inbox: config.inbox === true,
        ids: new Set(),
      });
    }
    if (!extra && (file === 'preset.json' || file === 'metadata.json')) groups.get(key).ids.add(id);
  }
  return [...groups.values()].sort((a, b) => a.order - b.order);
}

export function inbox(groups) {
  return (
    groups.find((group) => group.inbox)?.dir ?? 'actions/' + Object.keys(seed).find((key) => seed[key].inbox)
  );
}
