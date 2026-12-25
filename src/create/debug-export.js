import { pack } from '../../resources/workshop/archive.mjs';
import { toBase64 } from '../authoring/base64.js';
import { privateField, redact } from './debug.js';

const fields =
  'prompt sender userTask photo sent directory paths previews attachments scene backend model answer final finalAt reason outcome elapsed error notes skills solver undone'.split(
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
    media = new Map(),
    paths = new Map(),
    messages = new Map();
  for (const [path, data] of chat.media ?? []) {
    const name = path.slice(1);
    if (data instanceof Uint8Array) {
      const base64 = toBase64(data);
      media.set(base64, name);
      files.set(name, data);
      paths.set(data, name);
    } else files.set(name, redact(data, apiKey));
  }

  function reference(base64, prefix, mime, bytes) {
    if (!media.has(base64)) {
      const ext = /^(?:image|audio|video)\/(\w+)$/.exec(mime)?.[1] ?? 'bin';
      const name = 'media/attachment-' + media.size + '.' + ext;
      try {
        bytes ??= Uint8Array.fromBase64
          ? Uint8Array.fromBase64(base64)
          : Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      } catch {
        // A failed tool call can contain incomplete image data.
        return redact((prefix ?? '') + base64, apiKey);
      }
      media.set(base64, name);
      files.set(name, bytes);
    }
    return { $media: media.get(base64), prefix };
  }
  function encode(name, value) {
    if (privateField.test(name) || name === 'providerOptions' || name === 'providerMetadata') return;
    if (value instanceof Uint8Array)
      return paths.has(value)
        ? { $media: paths.get(value) }
        : reference(toBase64(value), undefined, this.mediaType, value);
    if (typeof value !== 'string') return value;
    const prefix = /^data:([^;,]+);base64,(?=.)/.exec(value);
    if (prefix) return reference(value.slice(prefix[0].length), prefix[0], prefix[1]);
    if (name === 'data' && (this.type === 'base64' || this.mimeType))
      return reference(value, undefined, this.mimeType ?? this.media_type);
    return redact(value, apiKey);
  }
  function write(name, data) {
    files.set(name + '.json', JSON.stringify(data, encode, 2));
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
    if (item.calls.length) save('tools/calls', item.calls);
    if (item.executions?.length)
      save(
        'rua/executions',
        item.executions.map((phase) => ({
          ...phase,
          messages: phase.messages.map((message) => ({ ...message, photo: message.photo })),
        })),
      );
    const changes = running ? chat.task.diff : item.changes ?? item.diff;
    if (changes?.size) save('workspace/changes', Object.fromEntries(changes));
    for (const [group, entries] of Map.groupBy(events, (event) => category(event.type))) save(group, entries);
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
      contexts: item.contexts?.map((history) => history.map(context)),
      context: item.messages?.map(context),
      recording: item.debug?.recording ?? 'off',
      records,
    };
  });
  write('conversation/turns', turns);
  write(
    'conversation/messages',
    Array.from(messages.keys(), ({ role, content }) => ({
      role,
      content:
        typeof content === 'string'
          ? content
          : content.filter((p) => ['text', 'file', 'image', 'tool-call', 'tool-result'].includes(p.type)),
    })),
  );
  write('session', {
    format: 'lite-agent-debug-v2',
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
