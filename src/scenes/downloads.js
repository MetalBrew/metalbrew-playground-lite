import { cache } from '../sandbox/cache.js';
import { msg } from '../locales/index.js';
import manifest from 'virtual:scene-resources';

export { manifest };

const resources = typeof document === 'undefined' ? null : cache(112 * 1024 ** 2);
// Background reads share the same versioned cache and byte budget as foreground reads.
const pending = new Map();
const resourceURLs = new Set(Object.values(manifest).map((file) => file.transportURL || file.url));
const resourceTimings = new Map();
const recordTimings = (entries) => {
  for (const entry of entries)
    if (entry.initiatorType === 'fetch' && resourceURLs.has(entry.name))
      resourceTimings.set(entry.name, entry);
};
const timingObserver = new PerformanceObserver((list) => recordTimings(list.getEntries()));
timingObserver.observe({ entryTypes: ['resource'] });

export class Downloads {
  constructor(report) {
    this.report = report;
    this.files = new Map();
    this.controller = new AbortController();
  }
  prefetch(keys) {
    if (!resources) return;
    for (const key of keys) {
      // Best effort. Foreground reads can retry a failed or cancelled prefetch.
      this.cachedBytes(key, this.controller.signal).catch(() => {});
    }
  }
  async cachedBytes(key, signal, status) {
    const { transportURL, url } = manifest[key];
    const address = transportURL || url;
    const cached = resources.get(address);
    if (cached) {
      if (status) status.cached = true;
      return cached;
    }
    const inflight = pending.get(address);
    if (inflight) {
      if (!status) return;
      status.cached = false;
      this.report(status);
      try {
        return await inflight.request;
      } catch (error) {
        signal.throwIfAborted();
        if (!inflight.background && !inflight.signal.aborted) throw error;
        return this.cachedBytes(key, signal, status);
      }
    }
    const request = this.fetchBytes(key, signal, status);
    pending.set(address, { request, signal, background: !status });
    try {
      const bytes = await request;
      resources.put(address, bytes, bytes.byteLength);
      return bytes;
    } finally {
      pending.delete(address);
    }
  }
  async load(keys) {
    return Promise.all(
      keys.map((key) => {
        const existing = this.files.get(key);
        if (existing && (existing.bytes || !existing.status.done)) {
          this.report({ ...existing.status, cached: existing.status.done ? true : existing.status.cached });
          return existing.promise;
        }
        const file = { status: { key, size: manifest[key].size, loaded: 0, cached: null, done: false } };
        this.files.set(key, file);
        file.promise = this.read(key, file, this.controller.signal).catch((error) => {
          if (this.files.get(key) === file) this.files.delete(key);
          throw error;
        });
        return file.promise;
      }),
    );
  }
  async read(key, file, signal) {
    const { status } = file;
    if (self.exampleAsset) {
      file.bytes = await self.exampleAsset(key, (cached, done) => {
        status.cached = cached;
        if (!done) this.report(status);
      });
    } else if (resources) {
      // Only pristine bytes are shared. Consumers can mutate or transfer their copy.
      file.bytes = (await this.cachedBytes(key, signal, status)).slice();
    } else {
      file.bytes = await this.fetchBytes(key, signal, status);
    }
    signal.throwIfAborted();
    Object.assign(status, { loaded: status.size, done: true });
    this.report(status);
    return file.bytes;
  }
  async fetchBytes(key, signal, status) {
    const { url: logicalURL, transportURL, size, encoding, decodedSize } = manifest[key];
    const url = transportURL || logicalURL;
    const started = performance.now();
    const response = await fetch(url, {
      signal,
      cache: url.includes('asset=') ? 'force-cache' : 'default',
      priority: status ? 'auto' : 'low',
    });
    if (!response.ok) throw new Error(msg.runtime.resourceFailed(response.status, key));
    const decoded =
      encoding &&
      response.headers
        .get('Content-Encoding')
        ?.split(',')
        .some((value) => value.trim() === encoding);
    const expectedSize = decodedSize ?? size;
    const stream =
      encoding && !decoded ? response.body.pipeThrough(new DecompressionStream(encoding)) : response.body;
    if (status) {
      status.cached = false;
      this.report(status);
    }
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
        if (status) {
          status.loaded = Math.round((offset / expectedSize) * size);
          this.report(status);
        }
      }
    } finally {
      reader.releaseLock();
    }
    if (offset !== expectedSize) throw new Error(msg.runtime.sizeChanged(key));
    if (status) {
      recordTimings(timingObserver.takeRecords());
      const timing = resourceTimings.get(url);
      status.cached =
        !!timing && timing.startTime >= started && timing.transferSize === 0 && timing.decodedBodySize > 0;
    }
    return bytes;
  }
  cancel() {
    this.controller.abort();
    this.controller = new AbortController();
    for (const [key, file] of this.files) if (!file.status.done) this.files.delete(key);
  }
  bytes(key) {
    return this.files.get(key).bytes;
  }
  json(key) {
    return JSON.parse(new TextDecoder().decode(this.bytes(key)));
  }
  release(keys) {
    for (const key of keys) {
      const file = this.files.get(key);
      if (file?.status.done) {
        file.bytes = null;
        file.promise = null;
      }
    }
  }
  async module(key) {
    const url = URL.createObjectURL(new Blob([this.bytes(key)], { type: 'text/javascript' }));
    try {
      return await import(/* @vite-ignore */ url);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}
