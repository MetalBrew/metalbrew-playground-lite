import { randomUUID } from '../authoring/uuid.js';

const types = { png: '89504e470d0a1a0a', jpeg: 'ffd8ff', gif: '47494638', webp: '52494646' };
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export function imageBytes(input) {
  let { data, mediaType } = typeof input === 'string' ? { data: input } : input;
  if (typeof data === 'string') {
    const match = /^data:(image\/[\w+-]+);base64,/i.exec(data.trimStart());
    if (match) {
      if (mediaType && mediaType !== match[1]) throw Error('Conflicting image types');
      mediaType = match[1].toLowerCase();
      data = data.trimStart().slice(match[0].length);
    }
    data = data.replace(/[\t\n\r ]/g, '');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data) || (data.includes('=') && data.length % 4))
      throw Error('Invalid base64');
    const decoded = atob(data);
    if (btoa(decoded).replace(/=+$/, '') !== data.replace(/=+$/, '')) throw Error('Invalid padding');
    data = Uint8Array.from(decoded, (c) => c.charCodeAt(0));
  }
  if (!(data instanceof Uint8Array) || !data.length) throw Error('Empty image');
  const head = hex(data.subarray(0, 12));
  const ext = Object.keys(types).find((key) => head.startsWith(types[key]));
  if (!ext || (mediaType && mediaType !== 'image/' + ext) || (ext === 'webp' && !head.endsWith('57454250')))
    throw Error('Invalid image type');
  if (
    (ext === 'png' && hex(data.slice(-8)) !== '49454e44ae426082') ||
    (ext === 'jpeg' && hex(data.slice(-2)) !== 'ffd9')
  )
    throw Error('Truncated image');
  return { data, mediaType: 'image/' + ext };
}

const index = '/media/index.jsonl';

export function mediaThrough(files, turn) {
  const kept = new Map();
  if (!files || !turn) return kept;
  const rows = [];
  for (const line of (files.get(index) || '').split('\n')) {
    if (!line) continue;
    const entry = JSON.parse(line);
    if (entry.turn > turn) continue;
    kept.set(entry.path, files.get(entry.path));
    rows.push(line);
  }
  if (rows.length) kept.set(index, rows.join('\n') + '\n');
  for (const [path, value] of files) {
    const match = path.match(/^\/media\/result-(\d+)-/);
    if (match && Number(match[1]) <= turn) kept.set(path, value);
  }
  return kept;
}

export async function collectImages(files, frames, origin, signal) {
  const content = [],
    previews = [],
    assets = [];
  for (const [i, frame] of frames.entries()) {
    signal.throwIfAborted();
    const { data, mediaType } = imageBytes(frame);
    let { width, height } = frame;
    if (!width || !height) {
      const bitmap = await createImageBitmap(new Blob([data], { type: mediaType }));
      ({ width, height } = bitmap);
      bitmap.close();
    }
    if (!width || !height) throw Error('Empty frame');
    const digest = crypto.subtle
      ? hex(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).slice(0, 24)
      : randomUUID();
    const path = '/media/' + digest + '.' + mediaType.split('/')[1];
    const { times, ...source } = origin;
    const info = {
      ...source,
      frame: i,
      timestamp: times?.[i + 1],
      name: frame.name ?? origin.name,
      path,
      width,
      height,
      mediaType,
      time: new Date().toISOString(),
    };
    signal.throwIfAborted();
    if (!files.has(path)) files.set(path, data);
    files.set(index, (files.get(index) || '') + JSON.stringify(info) + '\n');
    assets.push(info);
    previews.push({ data: files.get(path), mediaType, width, height, shared: frame.shared });
    content.push(
      { type: 'text', text: JSON.stringify(info) },
      {
        type: 'file',
        data: frame.preview ?? files.get(path),
        mediaType: frame.preview ? 'image/jpeg' : mediaType,
        filename: path,
        observation: !!origin.source,
      },
    );
  }
  return { content, previews, assets };
}

// Retire camera/tool images in batches to preserve append-only model prefixes.
// Keep user images, the first reference and the entire newest observation.
export function imageWindow(messages) {
  const frames = [];
  let newest;
  for (const message of messages) {
    if (!Array.isArray(message.content)) continue;
    for (const part of message.content) {
      if (part.type !== 'file' || !part.observation) continue;
      newest = message;
      frames.push(part);
    }
  }
  if (frames.length <= 6) return;
  const retired = new Set(frames.slice(1, -3));
  for (const part of newest.content) retired.delete(part);
  if (!retired.size) return;
  return {
    archived: retired.size,
    messages: messages.map((message) => {
      if (!message.content.some?.((part) => retired.has(part))) return message;
      const content = message.content.map((part) =>
        retired.has(part) ? { type: 'text', text: '[historical image archived]' } : part,
      );
      return { ...message, content };
    }),
  };
}
