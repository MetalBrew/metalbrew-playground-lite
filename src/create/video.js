import { activeProtocol } from '../authoring/model-transport.js';
import { imageBytes } from './media.js';

export function videoMode(config) {
  const kind = activeProtocol(config);
  const meta = config.metadata;
  const inputs = meta?.input_modalities ?? meta?.architecture?.input_modalities ?? meta?.modalities?.input;
  if (
    kind === 'anthropic' ||
    meta?.capabilities?.video === false ||
    (Array.isArray(inputs) && inputs.length && !inputs.some((m) => /^video\b/i.test(m)))
  )
    return 'frames';
  return kind === 'responses' ? 'reader' : 'inline';
}

export function rejectsInlineVideo(error) {
  return (
    [400, 415, 422].includes(error.statusCode) && /video/i.test([error.message, error.responseBody].join(' '))
  );
}

const video = (part) => part.type === 'file' && part.mediaType?.startsWith('video/');

// Keep native file parts in compatible conversations. When switching providers,
// convert only messages with video, without mutating prior turns or branches.
export async function prepareVideos(messages, config, signal, item, mode = videoMode(config)) {
  if (mode === 'inline') return messages;
  const next = [];
  for (const message of messages) {
    if (message.role !== 'user' || !message.content.some?.(video)) {
      next.push(message);
      continue;
    }
    const content = [];
    for (const part of message.content) {
      if (!video(part)) {
        content.push(part);
        continue;
      }
      signal.throwIfAborted();
      const { inspectVideo } = await import('../scenes/D01_motion_generation/studio/references.js');
      const file = new File([part.data], part.filename.split('/').pop(), { type: part.mediaType });
      const reader =
        mode === 'reader' ? { ...config, trace: item.debug?.model(config, 'inspect_video') } : undefined;
      const result = await inspectVideo({ file, id: file.name }, signal, {}, reader, item.prompt);
      item.debug?.record('context.video', {
        name: file.name,
        native: !!result.native,
        frames: result.frames,
      });
      for (const p of result.parts) {
        content.push(p.image_url ? { type: 'file', ...imageBytes(p.image_url.url) } : p);
      }
    }
    next.push({ ...message, content });
  }
  return next;
}
