import { msg } from '../locales/index.js';
import manifest, { scenes } from 'virtual:scene-resources';

export { manifest, scenes };
export const previewResource = (name, theme) => {
  const key = scenes[name].preview;
  const themed = theme === 'light' ? key?.replace(/\.webp$/, '-light.webp') : key;
  return manifest[themed] ? themed : key;
};
export const modelResources = (name) => scenes[name].resources;
export const resourceIdentity = (keys) => JSON.stringify(keys.map((key) => manifest[key].url).sort());
export const dynamicsResources = (name) => ['mujoco', `scenes/${name}/dynamics.mjb`, `scenes/${name}/dynamics.json`];
export const ikResources = ['physics/keyik.mjb', 'physics/keyik.json'];
export const keyikWeights = 'physics/keyik_hands.onnx';
export const runtimeResources = ['mujoco', 'ort', 'physics/daqp.mjs', 'physics/daqp.wasm', ...ikResources, keyikWeights];
const physicsResources = import.meta.glob('./*/physics-resources.js', { eager: true, import: 'default' });
export const sceneIdForModel = (modelId) => modelId.split('/', 1)[0];
export const scenePhysicsFiles = (modelId) => [`scenes/${modelId}/physics.mjb`, `scenes/${modelId}/physics.json`];
export const scenePhysicsGroups = (modelId) => physicsResources[`./${sceneIdForModel(modelId)}/physics-resources.js`]?.(modelId) ?? [];
export const sceneResources = (modelId) => [...runtimeResources, ...scenePhysicsFiles(modelId), ...scenePhysicsGroups(modelId).flatMap(({ resources }) => resources)];

const resourceURLs = new Set(Object.values(manifest).map((file) => file.transportURL || file.url));
const resourceTimings = new Map();
const recordTimings = (entries) => {
  for (const entry of entries) if (entry.initiatorType === 'fetch' && resourceURLs.has(entry.name)) resourceTimings.set(entry.name, entry);
};
const timingObserver = new PerformanceObserver((list) => recordTimings(list.getEntries()));
timingObserver.observe({ entryTypes: ['resource'] });

export class Downloads {
  constructor(report) {
    this.report = report;
    this.files = new Map();
    this.controller = new AbortController();
  }
  async load(keys) {
    return Promise.all(keys.map((key) => {
      const existing = this.files.get(key);
      if (existing && (existing.bytes || !existing.status.done)) {
        this.report({ ...existing.status, cached: existing.status.done ? true : existing.status.cached });
        return existing.promise;
      }
      const file = { status: { key, size: manifest[key].size, loaded: 0, cached: null, done: false } };
      this.files.set(key, file);
      file.promise = this.read(key, file, this.controller.signal).catch((error) => { if (this.files.get(key) === file) this.files.delete(key); throw error; });
      return file.promise;
    }));
  }
  async read(key, file, signal) {
    const { url: logicalURL, transportURL, size, encoding, decodedSize } = manifest[key];
    const url = transportURL || logicalURL;
    const started = performance.now();
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(msg.runtime.resourceFailed(response.status, key));
    const decoded = encoding && response.headers.get('Content-Encoding')?.split(',').some((value) => value.trim() === encoding);
    const expectedSize = decodedSize ?? size;
    const stream = encoding && !decoded ? response.body.pipeThrough(new DecompressionStream(encoding)) : response.body;
    file.status.cached = false;
    this.report(file.status);
    const reader = stream.getReader();
    const bytes = new Uint8Array(expectedSize);
    let offset = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value.byteLength > expectedSize - offset) {
          void reader.cancel();
          throw new Error(msg.runtime.sizeChanged(key));
        }
        bytes.set(value, offset);
        offset += value.byteLength;
        file.status.loaded = Math.round(offset / expectedSize * size);
        this.report(file.status);
      }
    } finally { reader.releaseLock(); }
    if (offset !== expectedSize) throw new Error(msg.runtime.sizeChanged(key));
    recordTimings(timingObserver.takeRecords());
    const timing = resourceTimings.get(url);
    file.status.cached = !!timing && timing.startTime >= started && timing.transferSize === 0 && timing.decodedBodySize > 0;
    file.bytes = bytes;
    file.status.loaded = size;
    file.status.done = true;
    this.report(file.status);
    return file.bytes;
  }
  cancel() {
    this.controller.abort();
    this.controller = new AbortController();
    for (const [key, file] of this.files) if (!file.status.done) this.files.delete(key);
  }
  bytes(key) { return this.files.get(key).bytes; }
  json(key) { return JSON.parse(new TextDecoder().decode(this.bytes(key))); }
  release(keys) {
    for (const key of keys) {
      const file = this.files.get(key);
      if (file?.status.done) { file.bytes = null; file.promise = null; }
    }
  }
  async module(key) {
    const url = URL.createObjectURL(new Blob([this.bytes(key)], { type: 'text/javascript' }));
    try { return await import(url); }
    finally { URL.revokeObjectURL(url); }
  }
}
