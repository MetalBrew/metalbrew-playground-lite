self.onmessage = async function start({ data: { code, manifest, scenes, channel, assets } }) {
  self.exampleResources = manifest;
  self.exampleScenes = scenes;
  self.exampleAsset = (key, report) =>
    new Promise((resolve, reject) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = ({ data }) => {
        if (data.downloading) return report?.(false);
        port1.close();
        report?.(data.cached, true);
        if (data.error) reject(Error(data.error));
        else resolve(data.bytes);
      };
      assets.postMessage(key, [port2]);
    });
  // Pyodide resolves wheels relative to indexURL, even after startup.
  // Only locally bundled wheel names can be resolved via the asset port.
  const wheels = new Map();
  for (const [key, file] of Object.entries(manifest)) {
    if (key.startsWith('python/') && key.endsWith('.whl')) {
      const url = new URL(file.url);
      wheels.set(url.origin + url.pathname, key);
    }
  }
  const fetchAsset = self.fetch.bind(self);
  self.fetch = async (input, init) => {
    const url = new URL(input.url ?? input, 'https://sandbox.invalid/');
    const key = wheels.get(url.origin + url.pathname);
    if (!key) return fetchAsset(input, init);
    return new Response(await self.exampleAsset(key), {
      headers: { 'Content-Type': 'application/octet-stream' },
    });
  };
  self.postMessage = channel.postMessage.bind(channel);
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  try {
    await import(/* @vite-ignore */ url);
    channel.onmessage = self.onmessage;
  } catch (error) {
    channel.postMessage({ bootError: String(error?.stack || error) });
  } finally {
    URL.revokeObjectURL(url);
  }
};
