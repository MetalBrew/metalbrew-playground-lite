const markers = ['completed', 'blocked', 'stopped'].map((state) => ({ state, tag: '[rua:' + state + ']' }));

export const outcomeGuide =
  '确认任务目标已达成或已回答问题时，最终回复以 [rua:completed] 开头。任务失败或受阻且确实无法继续时，以 [rua:blocked] 开头，简述已完成的部分、未完成的目标和原因。';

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
