const key = 'metalbrew.xr-mapping';

export function readMappingMode() {
  try {
    if (localStorage.getItem(key) === 'absolute') return 'absolute';
  } catch {}
  return 'relative';
}

export function saveMappingMode(mode) {
  try {
    localStorage.setItem(key, mode);
  } catch {}
}
