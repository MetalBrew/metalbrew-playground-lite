import { modelMessage } from './cache.js';
import start from './start.js?raw';
import { createFrame, source } from './frame.js';
import { serveAssets } from './assets.js';
import { manifest } from '../scenes/downloads.js';
import { scenes } from '../scenes/resources.js';
import { locale } from '../locales/index.js';

// Runs in a unique, opaque origin. Transfer both ports directly to the child
// worker so neither physics frames nor camera buffers go through the DOM.
function bootstrap() {
  window.addEventListener(
    'message',
    ({ data, ports }) => {
      const url = URL.createObjectURL(new Blob([data.code], { type: 'text/javascript' }));
      const worker = new Worker(url, { name: data.locale });
      worker.onerror = (e) => ports[2].postMessage(e.message || 'Example Worker failed');
      worker.postMessage(data.init, [ports[0], ports[1]]);
    },
    { once: true },
  );
}

export function sandboxWorker(name) {
  const { frame, ready } = createFrame(bootstrap);
  const channel = new MessageChannel(),
    files = new MessageChannel(),
    errors = new MessageChannel();
  const release = serveAssets(files);
  const handle = {
    postMessage(message, transfer = []) {
      if (name === 'notebook' && message.type === 'load') message = modelMessage(message, transfer);
      channel.port1.postMessage(message, transfer);
    },
    terminate() {
      for (const pair of [channel, errors]) pair.port1.close();
      release();
      frame.remove();
    },
  };
  const fail = (message) => handle.onerror?.(Error(message));
  errors.port1.onmessage = ({ data }) => fail(data);
  channel.port1.onmessage = (event) => {
    if (event.data?.bootError) return fail(event.data.bootError);
    handle.onmessage?.(event);
  };
  Promise.all([ready, source(name)])
    .then(([, code]) => {
      if (!frame.isConnected) return;
      const init = { code, manifest, scenes, channel: channel.port2, assets: files.port2 };
      frame.contentWindow.postMessage({ code: start, init, locale }, '*', [
        channel.port2,
        files.port2,
        errors.port2,
      ]);
    })
    .catch((error) => fail(error.message));
  return handle;
}
