import { z } from 'zod/mini';
import { fromBase64, toBase64 } from '../authoring/base64.js';
import { archiveWorkspace } from '../workspace/store.js';
import { canOpenOnDevice } from '../ui/mobile-layout.js';
import { openScene, readyRuntime, runtime } from './host.js';
import { bridgeId } from './local-bridge.js';
import { conversations } from './storage.js';
import { scenes } from './tree.js';
import { createTools } from './tools.js';
import { imageBytes } from './media.js';

let task;
function release() {
  if (!task) return;
  const previous = task;
  task = undefined;
  previous.connection.removeEventListener('abort', release);
  delete previous.live.releaseLocal;
  delete previous.live.localSignal;
  previous.controller.abort();
  previous.live.endAgentTask?.(previous.controller.signal);
}

function context(live, connection) {
  const backend = live.status().backend;
  if (task?.live === live && task.backend === backend && task.connection === connection) return task.ready;
  release();
  const controller = new AbortController();
  const { signal } = controller;
  const chat = conversations.get(bridgeId);
  if (!chat) throw Error('No active local session');
  const current = (task = { backend, controller, connection, live });
  live.releaseLocal = release;
  live.localSignal = signal;
  connection.addEventListener('abort', release, { once: true });
  current.ready = prepare().catch((error) => {
    if (task === current) release();
    throw error;
  });
  return current.ready;

  async function prepare() {
    await readyRuntime(live.project.id, signal, chat);
    signal.throwIfAborted();
    current.catalog = await createTools(
      (name, description, properties, run) => [
        name,
        { description, schema: z.strictObject(properties), run },
      ],
      signal,
      { folder: live.project.id, local: true },
    );
    return current;
  }
}

export async function executeLocal(tool, input, connection) {
  const live = runtime();
  if (tool === 'status')
    return {
      project: live?.project.id,
      backend: live?.status().backend,
      ready: !!live?.status().ready,
      selectedObject: live?.selectedObject ?? undefined,
      linkedObject: live?.linkedObject,
    };
  if (tool === 'scenes')
    return scenes()
      .filter((s) => canOpenOnDevice(s.id))
      .map(({ id, title }) => ({ id, title }));
  if (tool === 'open_scene') {
    const { id } = z.object({ id: z.string().check(z.minLength(1)) }).parse(input);
    if (!scenes().some((s) => s.id === id) || !canOpenOnDevice(id))
      throw Error('Unknown or unavailable scene');
    if (live) await openScene(id, connection);
    else {
      const { enterScene } = await import('../site.js');
      connection.throwIfAborted();
      await enterScene(id);
    }
    if (runtime()?.project.id !== id) throw Error('Could not open ' + id);
    if (live !== runtime()) release();
    return { project: id, ready: runtime().status().ready };
  }
  if (!live) throw Error('Use scenes and open_scene first');
  if (tool === 'end_task') {
    release();
    return { ended: true };
  }
  const { catalog, controller } = await context(live, connection);
  const { signal } = controller;
  signal.throwIfAborted();
  if (live !== runtime()) throw Error('Scene changed');
  const { files } = catalog;
  if (tool === 'export')
    return { base64: toBase64(await archiveWorkspace(live.project, live.exportNotebook)) };
  if (tool === 'pull') {
    const data = await files.read(z.string().check(z.minLength(1)).parse(input.path));
    if (data == null) throw Error('Not a file');
    return { base64: toBase64(typeof data === 'string' ? new TextEncoder().encode(data) : data) };
  }
  if (tool === 'push') {
    const { path, base64, binary } = z
      .object({ path: z.string().check(z.minLength(1)), base64: z.string(), binary: z.boolean() })
      .parse(input);
    const ref = await files.editable(path);
    const bytes = fromBase64(base64, true);
    const value = binary ? bytes : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    return { path: files.write(ref, value, 'external'), bytes: bytes.length };
  }
  if (tool === 'open_file') {
    if (live.project.files.get(input.path) == null) throw Error('Expected a project-relative file');
    live.editor.open(input.path);
    return { path: input.path };
  }
  catalog.activate(Object.keys(catalog.snapshot().groups));
  const tools = await catalog.current();
  if (tool === 'tools') {
    const entries = Object.entries(tools).filter(([name]) => !input.name || name === input.name);
    return Object.fromEntries(
      entries.map(([name, { description, schema }]) => [
        name,
        {
          description,
          ...(input.name || input.schemas ? { schema: z.toJSONSchema(schema, { io: 'input' }) } : {}),
        },
      ]),
    );
  }
  if (!Object.hasOwn(tools, tool)) throw Error('Unavailable tool. Call tools for the current catalog.');
  const { schema, run } = tools[tool];
  const args = schema.parse(input);
  if (tool === 'playground' && args.backend === 'real' && live.status().backend !== 'real')
    throw Error('Select REAL in Playground first');
  if (tool === 'ask_user' || (tool === 'workshop' && args.action === 'publish')) live.showLocalChat();
  const result = await run(args, () => {});
  if (result == null) throw Error('Execution unavailable');
  if (result.card && !signal.aborted) live.showLocalChat({ name: tool, card: result.card });
  const { framesForChat, image, ...rest } = result;
  if (!framesForChat && !image) return result;
  const images = (framesForChat ?? [image]).map((frame) => {
    const { data, mediaType } = imageBytes(frame);
    return { data: toBase64(data), mimeType: mediaType };
  });
  return { ...rest, images };
}
