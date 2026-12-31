window.addEventListener(
  'message',
  async ({ data: initial, ports: [port] }) => {
    const pending = new Map();
    let sequence = 0;
    let status = initial.status;
    function call(method, code, args) {
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        if (!['read', 'asset', 'stop'].includes(method) && !navigator.userActivation.isActive)
          throw Error('Start this action from a panel interaction');
        port.postMessage({ id, method, code, args, backend: status.backend, selected: status.selected });
        pending.set(id, { resolve, reject });
      });
    }
    port.onmessage = ({ data }) => {
      if (data.theme) document.documentElement.dataset.theme = data.theme;
      if (data.fonts)
        for (const { bytes, family, weight, unicodeRange } of data.fonts)
          document.fonts.add(new FontFace(family, bytes, { weight, unicodeRange }));
      if (data.status) {
        status = data.status;
        window.dispatchEvent(new CustomEvent('lite-status', { detail: status }));
      }
      if (data.output) window.dispatchEvent(new CustomEvent('lite-output', { detail: data.output }));
      const item = pending.get(data.id);
      if (item) {
        pending.delete(data.id);
        if (data.error) item.reject(Error(data.error));
        else item.resolve(data.value);
      }
    };
    window.lite = Object.freeze({
      get status() {
        return status;
      },
      ...(initial.status.scene && { scene: (tool, args = {}) => call('scene', tool, args) }),
      params: initial.params ?? {},
      asset: (path) => call('asset', path),
      run: (code, args) => call('run', code, args),
      script: (path, args) => call('script', path, args),
      python: (code) => call('python', code),
      stop: () => call('stop'),
      open: (path) => call('open', path),
    });
    document.documentElement.lang = initial.locale;
    document.documentElement.dataset.theme = initial.theme;
    const style = document.createElement('style');
    style.textContent =
      '@layer lite {' + initial.css + '\nbody{color:var(--ink);font-size:var(--text-body)}}';
    document.head.append(style);
    const page = new DOMParser().parseFromString(initial.html, 'text/html');
    const scripts = [
      ...page.querySelectorAll('script:not([type]),script[type="text/javascript"],script[type="module"]'),
    ];
    function resolve(path) {
      const url = new URL(path, 'https://workspace/' + initial.path);
      if (url.origin !== 'https://workspace') throw Error('Expected a workspace file');
      return decodeURIComponent(url.pathname.slice(1));
    }
    const source = (path) => call('read', resolve(path));
    try {
      for (const img of page.querySelectorAll('img[src]')) {
        const path = img.getAttribute('src');
        if (/^(data|blob):/.test(path)) continue;
        const bytes = await lite.asset(resolve(path));
        const type = path.endsWith('.svg') ? 'image/svg+xml' : '';
        img.src = URL.createObjectURL(new Blob([bytes], { type }));
      }
      for (const link of page.querySelectorAll('link[rel="stylesheet"]')) {
        const sheet = document.createElement('style');
        sheet.textContent = await source(link.getAttribute('href'));
        link.replaceWith(sheet);
      }
      for (const script of scripts) script.remove();
      document.head.append(...page.head.querySelectorAll('style'));
      document.body.replaceWith(page.body);
      const modules = [];
      for (const node of scripts) {
        const script = document.createElement('script');
        if (node.type) script.type = node.type;
        script.textContent = node.hasAttribute('src')
          ? await source(node.getAttribute('src'))
          : node.textContent;
        if (node.type === 'module')
          modules.push(
            new Promise((resolve, reject) => {
              script.onload = resolve;
              script.onerror = () => reject(Error('Cannot load panel module'));
            }),
          );
        document.body.append(script);
      }
      await Promise.all(modules);
      document.dispatchEvent(new Event('DOMContentLoaded', { bubbles: true }));
      window.dispatchEvent(new Event('load'));
    } catch (error) {
      document.body.textContent = error.message;
    }
  },
  { once: true },
);
