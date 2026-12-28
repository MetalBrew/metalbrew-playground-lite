export function mountPanel({ replay }, asset, code, send) {
  const root = document.getElementById('example-page');
  const detail = root.firstElementChild;
  for (const node of detail.querySelectorAll('[data-example-asset]')) {
    try {
      node.src = asset(node.dataset.exampleAsset);
    } catch {}
  }
  const command = (type, data) => send({ command: { ...data, type } });
  let lifetime = new AbortController();
  const context = { root, detail, command, state: {}, signal: lifetime.signal };
  root.addEventListener('click', (event) => {
    const link = event.target.closest('a, button[data-run]');
    if (link) {
      event.preventDefault();
      if (event.isTrusted && !replay)
        send({
          navigate: {
            href: link.getAttribute('href'),
            script: link.dataset.run,
            prompt: link.dataset.prompt ?? link.textContent.trim().replace(/\s+/g, ' '),
          },
        });
      return;
    }
    const button = event.target.closest('button[data-command]');
    if (!button || replay) return;
    const action = button.dataset.command;
    if (code.action?.(action, button, context)) return;
    if (action === 'objects') command('reset', { objectsOnly: true });
    else command(action);
  });
  for (const type of ['input', 'change'])
    root.addEventListener(type, (event) => code[type]?.(event.target, context));
  const fields = [...detail.querySelectorAll('output[data-state]')].map((node) => [
    node,
    node.dataset.state.split('.'),
  ]);
  return ({ value: status, reset = false }) => {
    context.reset = reset;
    if (reset) {
      lifetime.abort();
      lifetime = new AbortController();
      context.signal = lifetime.signal;
      context.state = {};
    }
    for (const [node, path] of fields) {
      const value = path.reduce(
        (obj, key) => (obj != null && Object.hasOwn(obj, key) ? obj[key] : undefined),
        status,
      );
      const text =
        typeof value === 'number'
          ? String(+value.toFixed(3))
          : typeof value === 'string' || typeof value === 'boolean'
            ? String(value)
            : '—';
      if (node.textContent !== text) node.textContent = text;
    }
    code.observe?.(status, context);
  };
}
