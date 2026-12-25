export function peerMessage({ sender, userTask, prompt, text = prompt }) {
  const source = userTask ? 'Delegated task: ' : 'Coordination message: ';
  return source + JSON.stringify({ sender, userTask, text });
}

// Only the task actually delivered to this turn can be passed on.
function currentTask(item) {
  const note = item?.notes?.findLast((n) => n.state === 'delivered' && (!n.sender || n.userTask || n.wake));
  if (note) return note.sender ? note.userTask : note.text;
  return item?.sender ? item.userTask : item?.prompt;
}

export function createTeam(running) {
  let members = new Map(),
    sequence = 0;
  let project, board;
  const boards = new Map(),
    threads = new WeakMap(),
    delivered = new WeakMap();
  const events = new EventTarget();
  const changed = (detail = null) => events.dispatchEvent(new CustomEvent('change', { detail }));
  const available = (binding) => members.size > 1 && !!binding && members.get(binding.id) === binding;
  const peers = (binding) =>
    [...members.keys()]
      .filter((id) => id !== binding.id)
      .map((id) => ({ id, active: running(id), last_direct_id: channel(binding, id).at(-1)?.id ?? null }));

  function sync(id, bindings) {
    if (project === id && bindings.length === members.size && bindings.every((b) => members.get(b.id) === b))
      return;
    project = id;
    board = boards.get(id);
    members = new Map(bindings.map((b) => [b.id, b]));
    changed();
  }

  function channel(binding, peer, create = false) {
    if (!available(binding)) throw Error('RUA team unavailable');
    if (peer == null) {
      if (create && !board) boards.set(project, (board = []));
      return board ?? [];
    }
    const other = members.get(peer);
    if (other === binding || !other) throw Error('Unknown RUA peer. Check team.peers()');
    const [a, b] = binding.id < peer ? [binding.group, other.group] : [other.group, binding.group];
    let pairs = threads.get(a);
    if (create && !pairs) threads.set(a, (pairs = new WeakMap()));
    if (create && !pairs.has(b)) pairs.set(b, []);
    return pairs?.get(b) ?? [];
  }

  function history(binding, peer, after = 0, before = null) {
    if (
      !Number.isSafeInteger(after) ||
      after < 0 ||
      (before != null && (!Number.isSafeInteger(before) || before < 1))
    ) {
      throw Error('Expected a valid message ID');
    }
    const log = channel(binding, peer);
    if (!after && before == null) return log;
    return log.filter((m) => m.id > after && (before == null || m.id < before));
  }

  function post(binding, peer, text, photo, userTask) {
    if (typeof text !== 'string' || !text.trim() || text.length > 1000)
      throw Error('Expected 1–1000 characters');
    const log = channel(binding, peer, true);
    const message = { id: ++sequence, time: Date.now(), from: binding.id, to: peer, text: text.trim() };
    if (userTask) message.userTask = userTask;
    if (photo) {
      message.hasImage = true;
      Object.defineProperty(message, 'photo', { value: photo });
    }
    log.push(message);
    changed(message);
    return message.id;
  }

  function wait(binding, peer, after, timeout, signal) {
    if (!Number.isFinite(timeout) || timeout < 0 || timeout > 60)
      throw Error('Expected timeout in seconds from 0 to 60');
    const recipient = members.get(peer),
      origin = project;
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
          if (project !== origin || recipient !== members.get(peer)) throw Error('RUA peer changed');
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

  function subscribe(binding, signal, receive) {
    const origin = project;
    events.addEventListener(
      'change',
      ({ detail: message }) => {
        if (!message || origin !== project || !available(binding)) return;
        if (message.to == null || message.from === binding.id || message.to === binding.id) receive(message);
      },
      { signal },
    );
  }

  function connect(binding, signal, wake, item) {
    if (!available(binding)) return;
    const origin = project;
    let known = members;
    return {
      request({ op, peer = null, text, photo, after, before, timeout, delegate = op === 'wake' }) {
        signal.throwIfAborted();
        if (project !== origin || !available(binding)) throw Error('RUA team unavailable');
        if (op === 'peers') {
          known = members;
          return peers(binding);
        }
        if (peer != null && known.get(peer) !== members.get(peer))
          throw Error('RUA peer changed. Check team.peers()');
        if (photo && (typeof photo !== 'string' || !photo.startsWith('data:image/jpeg;base64,')))
          throw Error('Expected JPEG photo');
        const userTask = delegate === true ? currentTask(item) : undefined;
        if (op === 'wake' && wake) {
          channel(binding, peer);
          if (peer == null) throw Error('Expected a RUA peer');
          return wake({ action: 'send', robot: peer, text, photo }, 'RUA · ' + binding.id, userTask);
        }
        if (op === 'broadcast') return post(binding, null, text, photo);
        if (op === 'send' && peer != null) return post(binding, peer, text, photo, userTask);
        if (op === 'history') return history(binding, peer, after, before).slice(-12);
        if (op === 'wait_for') return wait(binding, peer, after, timeout, signal);
        throw Error('Invalid RUA message request');
      },
      receive() {
        if (project !== origin || !available(binding)) return;
        const { group } = binding;
        let cursors = delivered.get(group);
        if (!cursors) delivered.set(group, (cursors = new WeakMap()));
        const unread = [],
          updates = [];
        for (const peer of [null, ...members.keys()]) {
          if (peer === binding.id) continue;
          const log = channel(binding, peer);
          const offset = cursors.get(log) ?? 0;
          if (offset === log.length) continue;
          for (let i = offset; i < log.length; i++) {
            if (log[i].from !== binding.id) unread.push(log[i]);
          }
          updates.push([log, log.length]);
        }
        if (!unread.length) {
          acknowledge();
          return;
        }
        unread.sort((a, b) => a.id - b.id);
        function acknowledge() {
          for (const [log, end] of updates) cursors.set(log, Math.max(end, cursors.get(log) ?? 0));
        }
        return { data: { count: unread.length, latest: unread.slice(-8) }, acknowledge };
      },
    };
  }

  return { sync, available, peers, history, connect, subscribe, events };
}
