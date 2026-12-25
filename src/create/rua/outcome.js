const markers = [
  ['completed', 'request fulfilled and verified, or question answered'],
  ['stopped', 'stopped before completion'],
  ['blocked', 'cannot continue without input or a missing prerequisite'],
].map(([state, meaning]) => ({ state, meaning, tag: '[rua:' + state + ']' }));

export const outcomeGuide =
  'Start only your final reply with one status marker, then give the user a concise answer. ' +
  markers.map(({ tag, meaning }) => tag + ' ' + meaning).join(', ') +
  '.';

// Keep the provider history intact for continuation. Buffer only a possible leading marker.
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
