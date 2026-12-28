// Host-only LRU. Values are source data or pristine templates, never live instances.
export function cache(limit) {
  const entries = new Map();
  let used = 0;
  function remove(key) {
    const entry = entries.get(key);
    if (!entry) return;
    entries.delete(key);
    used -= entry.size;
  }
  return {
    get(key) {
      const entry = entries.get(key);
      if (entry) {
        entries.delete(key);
        entries.set(key, entry);
        return entry.value;
      }
    },
    put(key, value, size) {
      remove(key);
      if (size > limit) return;
      entries.set(key, { value, size });
      used += size;
      while (used > limit || entries.size > 128) remove(entries.keys().next().value);
    },
  };
}

const binary = cache(48 * 1024 ** 2);
const keys = new WeakMap();

export function associateModel(physics, key) {
  keys.set(physics, key);
}

// A private, single-use return port is closed before loading project modules.
// During hot reload only the immutable compiled bytes need to cross the port.
export function modelMessage(message, transfer) {
  const environment = message.environment;
  const physics = environment?.physics;
  const key = keys.get(physics);
  if (!key) return message;
  const mjb = binary.get(key);
  if (mjb)
    return {
      ...message,
      environment: { ...environment, physics: { ...physics, mjb, xml: undefined, assets: undefined } },
    };
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = ({ data }) => {
    port1.close();
    if (data instanceof Uint8Array) binary.put(key, data, data.byteLength);
  };
  transfer.push(port2);
  return { ...message, modelPort: port2 };
}
