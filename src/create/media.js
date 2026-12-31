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

export function sourcePixel(info, sent, xy) {
  if (
    !Array.isArray(xy) ||
    xy.length !== 2 ||
    !xy.every((v, i) => Number.isFinite(v) && v >= 0 && v < (i ? sent.height : sent.width))
  )
    throw Error('Pixel outside model image');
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

export function cameraPixel(files, path, xy) {
  const entries = (files.get(index) ?? '').split('\n');
  for (let i = entries.length - 1; i >= 0; i--) {
    if (!entries[i].includes(path)) continue;
    const info = JSON.parse(entries[i]);
    if (info.path !== path || !info.instance || !info.camera) continue;
    const [width, height] = info.modelSize ?? [info.width, info.height];
    return { instance: info.instance, ...sourcePixel(info, { width, height }, xy) };
  }
  throw Error('Expected a camera image path from RUA.look or preview_pose');
}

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
    if (item.recalled) {
      const { info } = item.recalled;
      const data = files.get(info.path);
      const resized = item.resized ?? (info.review ? false : null);
      content.push(...(await imageParts(info, data, resized, true)));
      previews.push({ ...info, data });
      continue;
    }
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
      const size = item.frameSize;
      if (Array.isArray(size) && size.length === 2 && size.every((n) => Number.isSafeInteger(n) && n > 0))
        frame.frameSize = size;
      frame.frame = number++;
      frame.reference = item.reference && { ...item.reference, number };
      frame.timestamp = times?.[frame.frame];
      if (item.observation) Object.assign(frame, item.observation);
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
    const ref = item.reference;
    const resized = ref?.camera || ref?.kind === 'snapshot' ? null : item.resized;
    const parts = await imageParts(info, data, resized);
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
    content.push(...parts);
  }
  return { content, previews, assets };
}

// Only camera and RUA outputs opt into model sizing. Keep the archive, UI
// and pixel geometry at source size, including when a frame is recalled.
const mediumEdge = 768;
async function modelImage(info, data, resized) {
  const { width, height, mediaType, tiles } = info;
  // Bound the area as well as the long edge for portrait or mixed-aspect mosaics.
  const edge = Math.max(width, height);
  const limit =
    resized ??
    (tiles?.length > 1 ? Math.min(1440, edge * Math.sqrt((1440 * 270) / (width * height))) : mediumEdge);
  if (resized === undefined || resized === false || edge <= limit) return { data, mediaType, width, height };
  const bitmap = await createImageBitmap(new Blob([data], { type: mediaType }));
  return scaledImage(bitmap, limit);
}

export async function peerPhoto(photo) {
  const { data, mediaType } = imageBytes(photo);
  const bitmap = await createImageBitmap(new Blob([data], { type: mediaType }));
  const { width, height } = bitmap;
  if (Math.max(width, height) > mediumEdge) return scaledImage(bitmap, mediumEdge);
  bitmap.close();
  return { data, mediaType, width, height };
}

async function scaledImage(bitmap, limit) {
  const { width, height } = bitmap;
  const scale = limit / Math.max(width, height);
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  let canvas;
  try {
    canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, w, h);
  } finally {
    bitmap.close();
  }
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.88 });
  return { data: new Uint8Array(await blob.arrayBuffer()), mediaType: blob.type, width: w, height: h };
}

async function imageParts(info, data, resized, recalled = false) {
  const { id, path, camera, action, elapsed, width, height, reference, timestamp, crop, source, tiles } =
    info;
  const sent = await modelImage(info, data, resized);
  const scaled = width !== sent.width || height !== sent.height;
  const preview = info.frameSize && (info.frameSize[0] !== width || info.frameSize[1] !== height);
  if (scaled && !recalled) info.modelSize = [sent.width, sent.height];
  const capture = Array.isArray(timestamp) && new Set(timestamp).size === 1 ? timestamp[0] : timestamp;
  const caption = [
    recalled && 'Historical',
    info.review && 'Review@' + info.review,
    id ?? path,
    action,
    info.instance,
    typeof camera === 'string' && camera,
    preview && 'frame.rgb=' + info.frameSize.join('×'),
    width &&
      (preview ? 'preview=' : '') + width + '×' + height + (scaled ? '→' + sent.width + '×' + sent.height : ''),
    tiles?.length > 1 &&
      tiles.some(([w, h]) => w !== tiles[0][0] || h !== tiles[0][1]) &&
      'tiles=' + tiles.map((size) => size.join('×')).join(','),
    elapsed != null && (elapsed >= 0 ? '+' : '') + elapsed + 's',
    capture != null && 't=' + (typeof capture === 'number' ? +capture.toFixed(4) : capture),
    crop && 'ROI=' + crop,
    reference && 'reference=' + JSON.stringify(reference),
  ]
    .filter(Boolean)
    .join(' ');
  return [
    { type: 'text', text: caption, caption: id },
    {
      type: 'file',
      ...sent,
      filename: path,
      observation: !!source,
      id,
      action,
      recalled,
    },
  ];
}

export function visualTokens(part) {
  const pixels = part.width * part.height;
  if (part.mediaType?.startsWith('video/')) return Math.max(1600, Math.ceil(part.data.length / 256));
  return pixels ? Math.ceil(pixels / 800) + 12 : 1600;
}

const observationFloor = 8;
const observationMinimum = 24;

// Text compaction can also move photos out of view. Restore only the missing
// part of the working set, leaving the recent steps in their original order.
export function recentObservations(older, tail) {
  let kept = 0;
  for (const m of tail) if (Array.isArray(m.content)) kept += m.content.filter((p) => p.observation).length;
  if (kept >= observationMinimum) return [];
  const frames = [];
  scan: for (let i = older.length - 1; i >= 0; i--) {
    const { content } = older[i];
    if (!Array.isArray(content)) continue;
    for (let j = content.length - 1; j >= 0; j--) {
      if (!content[j].observation) continue;
      const pair = content[j - 1]?.caption ? [content[j - 1], content[j]] : [content[j]];
      frames.unshift(pair);
      if (frames.length + kept >= observationMinimum) {
        frames.splice(0, frames.length - Math.max(0, observationFloor - kept));
        break scan;
      }
    }
  }
  return frames.length ? [{ role: 'user', content: frames.flat() }] : [];
}

// RUA only. Retire whole observation groups together, including their captions.
// Recalled frames form a fresh batch even when the original action is old.
export function imageWindow(
  messages,
  { meta = {}, budget = Infinity, visualCost = visualTokens, stable = true } = {},
) {
  const groups = [];
  let count = 0,
    tokens = 0,
    bytes = 0,
    references = 0;
  for (const message of messages) {
    if (!Array.isArray(message.content)) continue;
    for (const part of message.content) {
      if (part.type !== 'file') continue;
      if (!part.observation) {
        if (part.mediaType?.startsWith('image/')) references++;
        continue;
      }
      const key = part.recalled ? message : (part.action ?? message);
      if (key !== groups.at(-1)?.key) groups.push({ key, frames: [] });
      groups.at(-1).frames.push(part);
      count++;
      tokens += visualCost(part);
      bytes += 4 * Math.ceil(part.data.length / 3);
    }
  }
  const maximum = (Number(meta.max_images) > 0 ? Number(meta.max_images) : Infinity) - references;
  const soft = Math.min(16384, Math.floor(budget * 0.15));
  const target = Math.floor((soft * 3) / 8);
  const visual = stable ? soft : Math.min(soft * 2, Math.floor(budget * 0.25));
  const providerBytes = Number(meta.max_request_bytes) || Infinity;
  const byteLimit = Math.min(8 * 1024 * 1024, providerBytes * 0.7);
  const fitsProvider = () => count <= maximum && bytes <= providerBytes;
  if (fitsProvider() && (count < observationMinimum || (tokens <= visual && bytes <= byteLimit))) return;
  const retired = new Set();
  const enough = () =>
    (count <= observationFloor && fitsProvider()) ||
    (count <= Math.floor(maximum * 0.75) && tokens <= target && bytes <= byteLimit / 2);
  for (const group of groups) {
    if (enough()) break;
    // Prefer a whole recent group, but keep the most recent portion of oversized groups.
    if (group === groups.at(-1) && count <= maximum && tokens <= soft && bytes <= byteLimit) break;
    for (const part of group.frames) {
      if ((count <= observationFloor && fitsProvider()) || (group === groups.at(-1) && enough())) break;
      retired.add(part);
      count--;
      tokens -= visualCost(part);
      bytes -= 4 * Math.ceil(part.data.length / 3);
    }
  }
  if (!retired.size) return;
  const next = [];
  for (const message of messages) {
    if (!message.content.some?.((p) => retired.has(p))) {
      next.push(message);
      continue;
    }
    const content = message.content.filter(
      (p, i, parts) => !retired.has(p) && !(p.caption && retired.has(parts[i + 1])),
    );
    if (content.length) next.push({ ...message, content });
  }
  return { archived: retired.size, messages: next, tokens, soft, target };
}
