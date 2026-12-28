import { Downloads, manifest } from '../scenes/downloads.js';

export function serveAssets(files) {
  const downloads = new Downloads(({ reply, loaded }) => {
    if (!loaded) reply.postMessage({ downloading: true });
  });
  files.port1.onmessage = async ({ data: key, ports: [reply] }) => {
    if (!reply) return;
    try {
      if (typeof key !== 'string' || !Object.hasOwn(manifest, key)) throw Error('Unknown public asset');
      // postMessage copies the bytes. Never transfer or detach the host cache entry.
      const status = { reply };
      const { signal } = downloads.controller;
      const bytes = await downloads.cachedBytes(key, signal, status);
      signal.throwIfAborted();
      reply.postMessage({ bytes, cached: status.cached });
    } catch (error) {
      reply.postMessage({ error: error.message });
    } finally {
      reply.close();
    }
  };
  return () => {
    files.port1.close();
    downloads.cancel();
  };
}
