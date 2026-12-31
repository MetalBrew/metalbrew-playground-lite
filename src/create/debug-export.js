import { pack } from '../../resources/workshop/archive.mjs';
import { byteIndex, inlineMedia, privateField, redact, TraceMedia } from './debug.js';

const fields =
  'prompt sender userTask photo sent directory paths previews attachments scene backend model answer final finalAt reason outcome elapsed error notes skills capabilities contextUsage citations undone'.split(
    ' ',
  );

function category(type) {
  if (type === 'api.request') return 'api/requests';
  if (type === 'api.text' || type.startsWith('api.tool')) return 'api/stream';
  if (type.startsWith('api.')) return 'api/responses';
  if (type.startsWith('rua.')) return 'rua/events';
  if (type.startsWith('tool.')) return 'tools/events';
  return 'conversation/events';
}

export function debugFile(chat, id, apiKey) {
  const files = new Map(),
    media = byteIndex(),
    blocks = new Map(),
    results = new Map(),
    paths = new Map(),
    messages = new Map();
  for (const [path, data] of chat.media ?? []) {
    const name = path.slice(1);
    if (data instanceof Uint8Array) {
      files.set(name, data);
      paths.set(media(data), name);
    } else {
      if (name.startsWith('media/result-')) results.set(data, name);
      files.set(name, redact(data, apiKey));
    }
  }

  function reference(bytes, prefix, mime) {
    const data = media(bytes);
    if (!paths.has(data)) {
      const ext = /^(?:image|audio|video)\/(\w+)$/.exec(mime)?.[1] ?? 'bin';
      const name = 'media/attachment-' + paths.size + '.' + ext;
      paths.set(data, name);
      files.set(name, data);
    }
    return { $media: paths.get(data), prefix };
  }
  function encode(name, value) {
    if (privateField.test(name)) return;
    if (value instanceof Uint8Array) return reference(value, undefined, this.mediaType);
    if (value instanceof TraceMedia) return reference(value.bytes, value.prefix, value.mime);
    if (typeof value !== 'string') return value;
    if (name === 'output' && this.type === 'tool.result' && results.has(value))
      return { $media: results.get(value) };
    if (name === 'text' && (this.parts || this.type === 'api.response')) {
      if (apiKey && (apiKey.length > 6 || value === apiKey))
        return value.replaceAll(apiKey, '*'.repeat(apiKey.length));
      return value;
    }
    const inline = inlineMedia(name, value, this, media);
    if (inline) return reference(inline.bytes, inline.prefix, inline.mime);
    return redact(value, apiKey);
  }
  function write(name, data) {
    files.set(name + '.json', JSON.stringify(data, encode));
  }

  function block(entry) {
    const json = typeof entry === 'string' ? entry : JSON.stringify(entry.value, encode);
    if (!blocks.has(json)) blocks.set(json, blocks.size);
    return blocks.get(json);
  }
  function request(event) {
    const { fields, raw } = event.body;
    if (!fields) return { ...event, body: raw };
    const body = Object.fromEntries(
      Object.entries(fields).map(([name, entry]) => [
        name,
        Array.isArray(entry) ? { $blocks: entry.flat().map(block) } : { $block: block(entry) },
      ]),
    );
    return { ...event, body };
  }
  const context = (message) => {
    if (!messages.has(message)) messages.set(message, messages.size);
    return messages.get(message);
  };
  const turns = chat.map((item, index) => {
    const turn = index + 1;
    const events = item.debug?.events ?? [];
    const running = chat.task?.item === item;
    const usage = item.usage;
    const number = String(turn).padStart(4, '0');
    const records = [];
    function save(group, data) {
      const path = group + '/' + number;
      write(path, data);
      records.push(path + '.json');
    }
    if (item.evidence) {
      const { actions, events, labels, outputs } = item.evidence;
      save('rua/evidence', { actions, events, labels, outputs });
    }
    if (item.calls.length) save('tools/calls', item.calls);
    if (item.executions?.length)
      save(
        'rua/executions',
        item.executions.map((phase) => ({
          ...phase,
          messages: phase.messages.map((message) => ({ ...message, photo: message.photo })),
        })),
      );
    const changes = running ? chat.task.diff : (item.changes ?? item.diff);
    if (changes?.size) save('workspace/changes', Object.fromEntries(changes));
    for (const [group, entries] of Map.groupBy(events, (event) => category(event.type))) {
      save(group, group === 'api/requests' ? entries.map(request) : entries);
    }
    return {
      turn,
      ...Object.fromEntries(fields.map((key) => [key, item[key]])),
      usage: usage && {
        model: usage.model,
        input: usage.input,
        output: usage.output,
        totalTokens: usage.totalTokens,
      },
      running,
      contexts: item.debug?.contexts.map((chunks) => chunks.flat().map(context)),
      context: item.messages?.map(context),
      recording: item.debug?.recording ?? 'off',
      records,
    };
  });
  write('conversation/turns', turns);
  write(
    'conversation/messages',
    Array.from(messages.keys(), ({ role, content, layer }) => ({
      role,
      layer,
      content:
        typeof content === 'string'
          ? content
          : content.filter((p) => ['text', 'file', 'image', 'tool-call', 'tool-result'].includes(p.type)),
    })),
  );
  write(
    'api/blocks',
    Array.from(blocks.keys(), (json) => JSON.parse(json)),
  );
  write('session', {
    format: 'lite-agent-debug-v3',
    build: typeof __PLAYGROUND_BUILD__ === 'undefined' ? undefined : __PLAYGROUND_BUILD__,
    blocks: 'api/blocks.json',
    requestBody: 'Replace top-level $block with blocks[index] and $blocks with indices.map(i => blocks[i]).',
    stream:
      'For text.$response use that response event ID in this turn. Slice text by parts pairs [ms from time, UTF-16 length], incrementing id per part.',
    mediaRefs:
      'Read tool.result output.$media as UTF-8. In request bodies use prefix (default empty) + base64(file).',
    exportedAt: Date.now(),
    timeUnit: 'unix-ms',
    id,
    kind: chat.binding ? 'rua' : 'global',
    robot: chat.binding?.id,
    backend: chat.binding?.backend ?? chat.at(-1)?.backend,
    project: chat.binding?.project ?? chat.at(-1)?.scene,
    title: chat[0]?.subject ?? chat.binding?.id ?? chat[0]?.prompt,
    turns: 'conversation/turns.json',
    messages: 'conversation/messages.json',
    media: [...files.keys()].filter((path) => path.startsWith('media/')),
  });
  return pack(files);
}
