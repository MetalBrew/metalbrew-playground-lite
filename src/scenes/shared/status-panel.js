export function bindStatusPanel(selector, prefix, fields, bind) {
  const panels = new WeakMap();
  return (status, { detail }) => {
    let panel = panels.get(detail);
    if (!panel || !detail.contains(panel.card)) {
      const card = detail.querySelector(selector);
      if (!card) {
        panels.delete(detail);
        return;
      }
      const nodes = Object.fromEntries(
        fields.map((name) => [name, card.querySelector(`[data-${prefix}-${name}]`)]),
      );
      if (Object.values(nodes).some((node) => !node)) return;
      panel = { card, update: bind(card, nodes) };
      panels.set(detail, panel);
    }
    panel.update(status);
  };
}

export function setStatusText(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

export function setStatusData(node, key, value) {
  const text = String(value);
  if (node.dataset[key] !== text) node.dataset[key] = text;
}
