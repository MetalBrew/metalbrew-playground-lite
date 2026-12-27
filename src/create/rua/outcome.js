const markers = ['completed', 'blocked', 'stopped'].map((state) => ({ state, tag: '[rua:' + state + ']' }));

export const outcomeGuide =
  '最终回复以 [rua:completed] 开头表示结果已验证或问题已回答。只有必须借助外部帮助才能继续时才用 [rua:blocked] 开头，并说明需要什么。';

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
