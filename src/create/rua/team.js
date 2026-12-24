export function createTeam(running) {
  let members = new Map(),
    sequence = 0;
  const board = [],
    threads = new Map(),
    delivered = new WeakMap();
  const events = new EventTarget();
  const changed = (detail = null) => events.dispatchEvent(new CustomEvent('change', { detail }));
  const available = (binding) => members.size > 1 && !!binding && members.get(binding.id) === binding;
  const peers = (binding) =>
    [...members.keys()]
      .filter((id) => id !== binding.id)
      .map((id) => ({ id, active: running(id), last_direct_id: channel(binding, id).at(-1)?.id ?? null }));

  function sync(bindings) {
    const next = new Map(bindings.map((b) => [b.id, b]));
    if (next.size === members.size && bindings.every((b) => members.get(b.id) === b)) return;
    const previous = members.values().next().value;
    if (
      !previous ||
      !bindings.length ||
      previous.project !== bindings[0].project ||
      previous.backend !== bindings[0].backend
    ) {
      board.length = 0;
    }
    for (const [key, thread] of threads) {
      if (thread.pair.some((b) => next.get(b.id) !== b)) threads.delete(key);
    }
    members = next;
    changed();
  }

  function channel(binding, peer, create = false) {
    if (!available(binding)) throw Error('RUA team unavailable');
    if (peer == null) return board;
    if (peer === binding.id || !members.has(peer)) throw Error('Unknown RUA peer. Check team.peers()');
    const key = JSON.stringify([binding.id, peer].sort());
    if (create && !threads.has(key)) threads.set(key, { pair: [binding, members.get(peer)], messages: [] });
    return threads.get(key)?.messages ?? [];
  }

  function history(binding, peer, after = 0, before = null) {
    if (
      !Number.isSafeInteger(after) ||
      after < 0 ||
      (before != null && (!Number.isSafeInteger(before) || before < 1))
    ) {
      throw Error('Expected a valid message ID');
    }
    return channel(binding, peer).filter((m) => m.id > after && (before == null || m.id < before));
  }

  function post(binding, peer, text, photo) {
    if (typeof text !== 'string' || !text.trim() || text.length > 1000)
      throw Error('Expected 1–1000 characters');
    const log = channel(binding, peer, true);
    const message = { id: ++sequence, time: Date.now(), from: binding.id, to: peer, text: text.trim() };
    if (photo) {
      message.hasImage = true;
      Object.defineProperty(message, 'photo', { value: photo });
    }
    log.push(message);
    if (log.length > 64) log.shift();
    changed(message);
    return message.id;
  }

  function wait(binding, peer, after, timeout, signal) {
    if (!Number.isFinite(timeout) || timeout < 0 || timeout > 60)
      throw Error('Expected timeout in seconds from 0 to 60');
    const recipient = members.get(peer);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(null), timeout * 1000);
      function finish(value, error) {
        clearTimeout(timer);
        events.removeEventListener('change', check);
        signal.removeEventListener('abort', check);
        if (error) reject(error);
        else resolve(value);
      }
      function check() {
        try {
          signal.throwIfAborted();
          if (recipient !== members.get(peer)) throw Error('RUA peer changed');
          const message = history(binding, peer, after).find((m) => m.from !== binding.id);
          if (message) finish(message);
        } catch (error) {
          finish(null, error);
        }
      }
      events.addEventListener('change', check);
      signal.addEventListener('abort', check);
      check();
    });
  }

  function connect(binding, signal, wake) {
    if (!available(binding)) return;
    let known = members;
    return {
      request({ op, peer = null, text, photo, after, before, timeout }) {
        signal.throwIfAborted();
        if (!available(binding)) throw Error('RUA team unavailable');
        if (op === 'peers') {
          known = members;
          return peers(binding);
        }
        if (peer != null && known.get(peer) !== members.get(peer))
          throw Error('RUA peer changed. Check team.peers()');
        if (photo && (typeof photo !== 'string' || !photo.startsWith('data:image/jpeg;base64,')))
          throw Error('Expected JPEG photo');
        if (op === 'wake' && wake) {
          channel(binding, peer);
          if (peer == null) throw Error('Expected a RUA peer');
          return wake({ action: 'send', robot: peer, text, photo }, 'RUA · ' + binding.id);
        }
        if (op === 'broadcast') return post(binding, null, text, photo);
        if (op === 'send' && peer != null) return post(binding, peer, text, photo);
        if (op === 'history') return history(binding, peer, after, before).slice(-12);
        if (op === 'wait_for') return wait(binding, peer, after, timeout, signal);
        throw Error('Invalid RUA message request');
      },
      receive() {
        if (!available(binding)) return;
        const cursor = delivered.get(binding) ?? 0;
        const incoming = history(binding, null, cursor);
        for (const { pair, messages } of threads.values()) {
          if (pair.includes(binding)) incoming.push(...messages.filter((m) => m.id > cursor));
        }
        const unread = incoming.filter((m) => m.from !== binding.id).sort((a, b) => a.id - b.id);
        if (!unread.length) return;
        const data = { count: unread.length, latest: unread.slice(-8) };
        return { data, acknowledge: () => delivered.set(binding, unread.at(-1).id) };
      },
    };
  }

  return { sync, available, peers, history, connect, events };
}
