// Only Live can delegate. A fresh visitor turn permits scene work. A handoff
// over the character's own speech can only choose an expressive motion.
export function dialogue({ line, delegate, acknowledge, missing, speech }) {
  const history = [],
    seen = new Set();
  let last,
    target,
    settle,
    expire,
    fresh = false,
    userEnd,
    stale,
    speaking = false,
    silence;
  function clear() {
    clearTimeout(settle);
    clearTimeout(expire);
    settle = target = null;
  }
  function schedule() {
    if (!target || (!fresh && !speaking) || settle) return;
    settle = setTimeout(() => {
      const { id } = target;
      clear();
      const expressionOnly = !fresh;
      fresh = false;
      if (!expressionOnly) last = null;
      if (expressionOnly && !speaking) return missing(id);
      delegate(id, structuredClone(history), expressionOnly);
    }, 240);
  }
  function quiet() {
    clearTimeout(silence);
    speaking = false;
    speech?.(false);
  }
  function add(role, text, event) {
    if (!text) return;
    if (!event || last?.role !== role || !last.delta || event.start_ms - last.end > 1250) {
      const entry = { role, text: '' };
      history.push(entry);
      if (history.length > 80) history.shift();
      last = { role, entry, paint: line(role), delta: !!event };
    }
    last.end = event?.end_ms;
    last.entry.text = (last.entry.text + text).slice(-2400);
    last.paint(last.entry.text);
    if (role === 'user') {
      quiet();
      if (target && event?.start_ms > target.offset + 1200) {
        missing(target.id);
        clear();
      }
      userEnd = event?.end_ms;
      clearTimeout(stale);
      stale = setTimeout(() => {
        fresh = false;
      }, 5000);
      fresh = true;
      clearTimeout(settle);
      settle = null;
    } else {
      // Live transcripts have approximate intervals and no turn-end event.
      if (!speaking) speech?.(true);
      speaking = true;
      clearTimeout(silence);
      const interval = event?.end_ms - event?.start_ms || 0;
      silence = setTimeout(quiet, Math.max(850, Math.min(interval, 2500)));
    }
    schedule();
  }
  function receive(event) {
    if (event.event_id && seen.has(event.event_id)) return;
    if (event.event_id) seen.add(event.event_id);
    if (event.type === 'session.input_transcript.delta') add('user', event.delta, event);
    if (event.type === 'session.output_transcript.delta') add('assistant', event.delta, event);
    if (event.type !== 'session.delegation.created' || event.delegation?.target !== 'client') return;
    const id = event.delegation.id;
    if (!id || seen.has(id)) return;
    seen.add(id);
    acknowledge?.(id);
    if (target) missing(target.id);
    clear();
    if (event.offset_ms - userEnd > 3500) fresh = false;
    target = { id, offset: event.offset_ms };
    expire = setTimeout(() => {
      clear();
      missing(id);
    }, 3500);
    schedule();
  }
  return {
    history,
    receive,
    add,
    stop() {
      quiet();
      clear();
      fresh = false;
      userEnd = last = undefined;
      clearTimeout(stale);
      seen.clear();
    },
  };
}
