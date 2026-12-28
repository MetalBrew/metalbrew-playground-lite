const policy = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' blob:",
  'worker-src blob:',
  'connect-src blob: data:',
  'img-src blob: data:',
  'media-src blob: data:',
  'font-src blob: data:',
  "style-src 'unsafe-inline'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const bundles = new Map();

export function source(name) {
  if (!bundles.has(name)) {
    const version = __PLAYGROUND_BUILD__.time;
    const url = import.meta.env.BASE_URL + 'example-runtime/' + name + '.js?v=' + version;
    const task = fetch(url)
      .then((response) => {
        if (!response.ok) throw Error('Cannot load ' + name + ' runtime');
        return response.blob();
      })
      .catch((error) => {
        bundles.delete(name);
        throw error;
      });
    bundles.set(name, task);
  }
  return bundles.get(name);
}

export function createFrame(bootstrap, parent) {
  const frame = document.createElement('iframe');
  frame.sandbox = 'allow-scripts';
  frame.referrerPolicy = 'no-referrer';
  frame.hidden = !parent;
  frame.srcdoc = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><style>html,body{color-scheme:light dark;background:transparent}</style><body><script>${typeof bootstrap === 'string' ? bootstrap : '(' + bootstrap + ')()'}</script>`;
  const ready = new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
  (parent ?? document.body).append(frame);
  return { frame, ready };
}
