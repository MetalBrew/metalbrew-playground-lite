export function initialize({ visual }) {
  let hidden = new Set();
  return ({ status, reset }) => {
    if (!status?.parkedParcels) return;
    const next = new Set(status.parkedParcels);
    for (const name of hidden) if (!next.has(name)) visual.visible(name, true);
    for (const name of next) if (reset || !hidden.has(name)) visual.visible(name, false);
    hidden = next;
  };
}
