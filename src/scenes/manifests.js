const files = import.meta.glob('./[A-Z][0-9][0-9]_*/playground.json', { eager: true, import: 'default' });
export const manifests = new Map(
  Object.entries(files)
    .map(([path, config]) => [path.split('/')[1], config])
    .sort(([a], [b]) => a.localeCompare(b)),
);
