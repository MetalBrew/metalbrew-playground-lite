const markers = ['completed', 'blocked', 'stopped'].map((state) => ({ state, tag: '[rua:' + state + ']' }));

export const outcomeGuide =
  'Start your final reply with [rua:completed] for a verified result or answered question, or [rua:blocked] only when further progress requires outside help. State what is needed.';

export function ruaReply(write) {
  let prefix = '',
    marker;
  function text(delta) {
    if (prefix == null) return write(delta);
    prefix += delta;
    const start = prefix.trimStart();
    if (!marker) {
      marker = markers.find(({ tag }) => start.startsWith(tag));
      if (marker) prefix = start.slice(marker.tag.length);
      else if (markers.some(({ tag }) => tag.startsWith(start))) return;
    }
    if (marker) {
      prefix = prefix.trimStart();
      if (!prefix) return;
    }
    write(prefix);
    prefix = null;
  }
  function finish(raw) {
    if (prefix) write(prefix);
    return {
      outcome: marker?.state,
      final: marker ? raw.trimStart().slice(marker.tag.length).trimStart() : raw,
    };
  }
  return { text, finish };
}
