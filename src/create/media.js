import { randomUUID } from '../authoring/uuid.js';
import { fromBase64, toBase64 } from '../authoring/base64.js';

const videos = {
  mp4: 'mp4',
  m4v: 'mp4',
  mov: 'quicktime',
  webm: 'webm',
  ogv: 'ogg',
  mkv: 'x-matroska',
  avi: 'x-msvideo',
  '3gp': '3gpp',
  m2ts: 'mp2t',
  flv: 'x-flv',
  mpeg: 'mpeg',
  mpg: 'mpeg',
};

export function videoType({ type, name }) {
  if (type?.startsWith('video/')) return type.split(';')[0].toLowerCase();
  const ext = /\.([^.]+)$/.exec(name ?? '')?.[1].toLowerCase();
  if (Object.hasOwn(videos, ext)) return 'video/' + videos[ext];
}

function videoExtension(type) {
  const subtype = type.slice(6);
  return (
    Object.keys(videos).find((key) => videos[key] === subtype) ??
    (/^[a-z0-9-]+$/.test(subtype) ? subtype : 'video')
  );
}

const types = { png: '89504e470d0a1a0a', jpeg: 'ffd8ff', gif: '47494638', webp: '52494646' };
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export function isImage({ type, name }) {
  return /^image\/(png|jpeg|webp|gif)$/.test(type) || /\.(png|jpe?g|gif|webp)$/i.test(name);
}

export function ruaPrompts(live, binding, locale) {
  if (!binding?.id || binding.backend !== 'sim' || binding.project !== live?.project.id) return [];
  const entries = live.status().config?.ruaPrompts;
  if (!Array.isArray(entries)) return [];
  const prompts = [];
  for (const entry of entries) {
    if (entry?.robot !== binding.id) continue;
    const text = typeof entry.prompt === 'string' ? entry.prompt : entry.prompt?.[locale];
    const prompt = typeof text === 'string' ? text.trim() : '';
    const images = [];
    const paths = Array.isArray(entry.images) ? entry.images : [];
    for (const path of new Set(paths)) {
      if (typeof path !== 'string' || !isImage({ name: path })) continue;
      const data = live.project.files.get(path);
      if (!(data instanceof Uint8Array)) continue;
      try {
        const frame = imageBytes({ data });
        const preview = 'data:' + frame.mediaType + ';base64,' + toBase64(data);
        images.push({ name: path.split('/').at(-1), frame, preview });
      } catch {
        // A damaged project image should not hide the remaining suggestions.
      }
    }
    if (prompt || images.length) prompts.push({ prompt, images });
  }
  return prompts;
}

export function photoAttachment(file, frame, preview, original = file) {
  const reference = frame.reference ?? { kind: 'photo', name: file.name };
  return { id: randomUUID(), file, frame: { ...frame, reference }, preview, original };
}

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
    data = fromBase64(data, true);
  }
  if (!(data instanceof Uint8Array) || !data.length) throw Error('Empty image');
  const head = hex(data.subarray(0, 12));
  const ext = Object.keys(types).find((key) => head.startsWith(types[key]));
  if (!ext || (mediaType && mediaType !== 'image/' + ext) || (ext === 'webp' && !head.endsWith('57454250')))
    throw Error('Invalid image type');
  if (
    (ext === 'png' && hex(data.subarray(-8)) !== '49454e44ae426082') ||
    (ext === 'jpeg' && hex(data.subarray(-2)) !== 'ffd9')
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

export async function collectMedia(files, items, origin, signal) {
  const content = [],
    previews = [],
    assets = [];
  let number = 0;
  const { times, ...source } = origin;
  for (const item of items) {
    signal.throwIfAborted();
    const video = item.mediaType?.startsWith('video/');
    const { data, mediaType } = video ? item : imageBytes(item);
    if (video && (!(data instanceof Uint8Array) || !data.length)) throw Error('Empty video');
    const frame = {};
    if (!video) {
      let { width, height } = item;
      if (!width || !height) {
        const bitmap = await createImageBitmap(new Blob([data], { type: mediaType }));
        ({ width, height } = bitmap);
        bitmap.close();
      }
      if (!width || !height) throw Error('Empty frame');
      frame.width = width;
      frame.height = height;
      frame.frame = number++;
      frame.reference = item.reference && { ...item.reference, number };
      frame.timestamp = times?.[number];
    }
    const digest = crypto.subtle
      ? hex(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).slice(0, 24)
      : randomUUID();
    const ext = video ? videoExtension(mediaType) : mediaType.split('/')[1];
    const path = '/media/' + digest + '.' + ext;
    const info = {
      ...source,
      ...frame,
      name: item.name ?? origin.name,
      path,
      mediaType,
      time: new Date().toISOString(),
    };
    signal.throwIfAborted();
    if (!files.has(path)) files.set(path, data);
    files.set(index, (files.get(index) || '') + JSON.stringify(info) + '\n');
    assets.push(info);
    if (!video)
      previews.push({
        data: files.get(path),
        mediaType,
        width: frame.width,
        height: frame.height,
        shared: item.shared,
      });
    content.push(
      { type: 'text', text: JSON.stringify(info) },
      {
        type: 'file',
        data: item.preview ?? files.get(path),
        mediaType: item.preview ? 'image/jpeg' : mediaType,
        filename: path,
        observation: !!origin.source,
      },
    );
  }
  return { content, previews, assets };
}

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
