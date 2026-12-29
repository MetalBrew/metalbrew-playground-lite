import { seconds } from './clock.js';

// Entries are owned by their turn. Branching a conversation only inherits earlier turns.
const labelPattern = /^[\p{L}\p{N}_-]{1,40}$/u;

// Report once with the action ID, even when join() is delayed or its result is discarded.
const feedbackKeys = [
  'warning', 'ok', 'duration', 'at', 'anchor_at', 'error_m', 'anchor_error_m', 'err_deg',
  'width_m', 'effort', 'delta_width_m', 'delta_effort', 'tcps', 'ik_error',
];

function motionFeedback(op, result) {
  if (!result || result.submitted === false || !['goto', 'arc', 'gripper'].includes(op)) return;
  const values = {};
  for (const key of feedbackKeys) {
    if (result[key] != null) values[key] = result[key];
  }
  if (Object.keys(values).length)
    return JSON.stringify(values, (_, value) => (typeof value === 'number' ? +value.toFixed(5) : value));
}

export function evidenceStore(chat, item) {
  const turn = chat.length;
  const records = (item.evidence = { actions: [], events: [], images: [], labels: [], outputs: [] });
  const images = new Map(),
    labels = new Map(),
    actions = new Map(),
    outputs = new Map();
  for (const entry of chat) {
    if (!entry.evidence) continue;
    for (const frame of entry.evidence.images) images.set(frame.info.id, frame);
    for (const action of entry.evidence.actions) actions.set(action.id, action);
    for (const [name, id] of entry.evidence.labels) labels.set(name, id);
    for (const [id, path] of entry.evidence.outputs) outputs.set(id, path);
  }
  let sequence = 0,
    reported = 0,
    current;
  function changes(failed = false) {
    const steps = records.actions.slice(reported);
    // A launched action may finish after its first report.
    reported = records.actions.length;
    if (current && current.end == null) reported--;
    return steps
      .map(({ id, input, start, end, error, result, rejected, interrupted }) => {
        let status;
        if (interrupted) status = 'interrupted';
        else if (rejected || result?.submitted === false) status = 'rejected';
        else if (error) status = 'outcome unknown';
        else if (failed && end != null) status = 'completed';
        return [
          id,
          input.op,
          input.other != null ? 'both' : input.side,
          start == null ? 'pending' : 't=' + start + '…' + (end ?? 'pending'),
          status,
          motionFeedback(input.op, result),
        ]
          .filter(Boolean)
          .join(' ');
      })
      .join('\n');
  }
  function begin(input, requested) {
    const id = 'A' + turn + '.' + (records.actions.length + 1);
    current = { id, requested, input, images: [], states: [], samples: [] };
    actions.set(id, current);
    records.actions.push(current);
    return current;
  }
  function frame(data, now) {
    const timestamp = data.timestamp ?? now;
    const at = Array.isArray(timestamp) ? Math.max(...timestamp.filter(Number.isFinite)) : timestamp;
    const id = 'I' + turn + '.' + ++sequence;
    const action = data.review
      ? actions.get(data.review.action)
      : records.actions.findLast((a) => a.start <= at);
    data.observation = {
      id,
      at,
      action: action?.id,
      review: data.review?.origin,
      elapsed: action ? seconds(at - action.start) : undefined,
      camera: data.camera,
      crop: data.crop,
      timestamp,
      tiles: data.tiles ?? undefined,
    };
    action?.images.push(id);
  }
  function save(assets, frames, content) {
    let index = 0;
    for (const data of frames) {
      if (data.recalled) continue;
      const info = assets[index++];
      if (!info?.id) continue;
      // Only coalesce an automatic image that is byte-identical to a visible frame.
      if (data.automatic && content) {
        const previous = item.messages?.findLast((m) =>
          m.content.some?.((p) => p.id && p.filename === info.path),
        );
        const same = previous?.content.find((p) => p.filename === info.path && p.id);
        const position = content.findIndex((p) => p.id === info.id);
        if (
          same &&
          position > 0 &&
          same.width === content[position].width &&
          same.height === content[position].height
        ) {
          content.splice(position - 1, 2, {
            type: 'text',
            text: content[position - 1].text + ' identical to ' + same.id,
          });
        }
      }
      const entry = { info };
      images.set(info.id, entry);
      records.images.push(entry);
    }
  }
  function output(path) {
    const id = 'O' + turn + '.' + (records.outputs.length + 1);
    records.outputs.push([id, path]);
    outputs.set(id, path);
    return id;
  }
  const marks = () => Object.fromEntries(labels);
  function visible(id) {
    const match = (p) => p.type === 'file' && p.id === id;
    return item.messages?.findLast((m) => m.content.some?.(match))?.content.findLast(match);
  }
  function read({ op, id, label, offset = 0, section, resized, xy }, publish) {
    if (!Number.isSafeInteger(offset) || offset < 0) throw Error('Expected nonnegative offset');
    if (op === 'marks') return marks();
    if (op === 'mark') {
      if (typeof label !== 'string' || !labelPattern.test(label))
        throw Error('Use 1–40 letters, digits, _ or -');
      if (!images.has(id) || !visible(id)) throw Error('Mark a visible image ID');
      if (labels.has(label) && labels.get(label) !== id) throw Error('Label already in use');
      if (!labels.has(label)) records.labels.push([label, id]);
      labels.set(label, id);
      return { label, id };
    }
    const image = images.get(labels.get(id) ?? id);
    if (op === 'source_pixel') {
      const info = image?.info;
      const sent = info && visible(info.id);
      if (!sent || info.review) throw Error('Expected a visible observation image');
      if (
        !Array.isArray(xy) ||
        xy.length !== 2 ||
        !xy.every((v, i) => Number.isFinite(v) && v >= 0 && v < (i ? sent.height : sent.width))
      )
        throw Error('Pixel outside model image');
      // Map pixel centers before rounding. Tiles are top-aligned at native scale.
      let x = Math.floor(((xy[0] + 0.5) * info.width) / sent.width);
      const y = Math.floor(((xy[1] + 0.5) * info.height) / sent.height);
      const names = info.camera?.split(',');
      for (const [i, [w, h]] of (info.tiles ?? [[info.width, info.height]]).entries()) {
        if (x < w) {
          if (y >= h) break;
          return { camera: names?.[i], xy: [x + (info.crop?.[0] ?? 0), y + (info.crop?.[1] ?? 0)] };
        }
        x -= w;
      }
      throw Error('Pixel outside camera tiles');
    }
    if (op !== 'recall') throw Error('Unknown evidence request');
    if (image) {
      publish({ recalled: { info: image.info, data: chat.media.get(image.info.path) }, resized });
      return image.info.id;
    }
    const action = actions.get(id);
    if (action && !section) {
      const { input, result, start, end, error, images, states } = action;
      return {
        id,
        op: input.op,
        side: input.side,
        start,
        end,
        error,
        submitted: result?.submitted,
        images,
        states: states.length,
        samples: action.samples.length,
      };
    }
    let text;
    if (action && ['states', 'samples'].includes(section)) {
      const rows = action[section];
      const end = Math.min(rows.length, offset + (section === 'states' ? 1 : 20));
      return { rows: rows.slice(offset, end), total: rows.length, next: end < rows.length ? end : undefined };
    }
    if (action && ['input', 'result'].includes(section)) text = JSON.stringify(action[section]);
    else if (outputs.has(id)) text = chat.media.get(outputs.get(id));
    if (text == null) throw Error('Unknown action, image, label or output');
    const next = offset + 3000;
    return {
      text: text.slice(offset, next),
      total: text.length,
      next: next < text.length ? next : undefined,
    };
  }
  function cite() {
    const cited = new Map();
    for (const [, label] of (item.final ?? '').matchAll(/\[image:([\p{L}\p{N}_-]{1,40})\]/gu)) {
      const frame = images.get(labels.get(label));
      if (frame) cited.set(label, { ...frame.info, label, data: chat.media.get(frame.info.path) });
    }
    if (cited.size) item.citations = [...cited.values()];
  }
  return {
    turn,
    records,
    begin,
    changes,
    frame,
    save,
    output,
    read,
    cite,
    marks,
    get current() {
      return current;
    },
  };
}
