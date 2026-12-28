window.addEventListener('message', async function launch({ source, data, ports: [port] }) {
  if (source !== parent || !data?.code || !port) return;
  window.removeEventListener('message', launch);
  const url = URL.createObjectURL(new Blob([data.code], { type: 'text/javascript' }));
  try {
    window.exampleLocale = data.locale;
    window.exampleResources = data.manifest;
    window.exampleScenes = data.scenes;
    const { start } = await import(url);
    await start(port, data);
  } catch (error) {
    port.postMessage({ id: 0, error: String(error.message || error) });
  } finally {
    URL.revokeObjectURL(url);
  }
});
