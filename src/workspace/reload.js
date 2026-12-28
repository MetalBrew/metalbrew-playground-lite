import { equal } from './store.js';

export const imports = /^[ \t]*(?:import|export)\s+(?:(?:[^'";]+?)\s+from\s+)?(['"])([^'"]+)\1/gm;

export const resolveModule = (path, name) =>
  name.startsWith('.') ? new URL(name, 'https://workspace/' + path).pathname.slice(1) : name;

export function moduleInputs(files, name) {
  const inputs = new Map();
  function visit(path) {
    if (inputs.has(path)) return;
    const source = files.get(path);
    inputs.set(path, source);
    if (!path.endsWith('.js') || typeof source !== 'string') return;
    for (const match of source.matchAll(imports)) {
      const dep = resolveModule(path, match[2]);
      if (dep === '@lite/assets') {
        for (const [key, value] of files) if (key.startsWith('scene/assets/')) inputs.set(key, value);
      } else if (files.has(dep)) visit(dep);
    }
  }
  visit('scene/scripts/' + name + '.js');
  return inputs;
}

export function trackFiles(files) {
  const inputs = new Map();
  function get(path) {
    const value = files.get(path);
    inputs.set(path, value);
    return value;
  }
  return { files: { get, has: (path) => get(path) !== undefined }, inputs };
}

export function inputsMatch(inputs, files) {
  for (const [path, value] of inputs) if (!equal(files.get(path), value)) return false;
  return true;
}

export function sameInputs(a, b) {
  return !!a && a.size === b.size && inputsMatch(b, a);
}

export function reloadPlan(previous, next) {
  const a = previous.entry.config,
    b = next.entry.config;
  return {
    visual:
      a.mode !== b.mode ||
      a.model !== b.model ||
      !sameInputs(previous.visualInputs, next.visualInputs),
    panel: !!a.demo !== !!b.demo || a.home !== b.home || !sameInputs(previous.panelInputs, next.panelInputs),
  };
}
