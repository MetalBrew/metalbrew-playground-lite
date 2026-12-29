import { chooseChat, activeId, turns } from './storage.js';

let live, session, previousScene, reloading;
export const activeProject = () => live?.project;
const scopes = new WeakMap();
export const runtime = (signal) => {
  const scope = scopes.get(signal);
  if (!scope) return live;
  if (scope.live === live && scope.revision === live.revision) return scope.context;
};

export async function reloadWorkspace(id, rebuild) {
  if (reloading?.id === id) return reloading.done;
  if (live?.project.id !== id || live.status().backend !== 'sim') return rebuild();
  const state = { id, chat: !session.node.hidden };
  reloading = state;
  state.done = Promise.resolve()
    .then(rebuild)
    .finally(() => {
      if (reloading !== state) return;
      reloading = null;
      if (!live) session.stop();
    });
  return state.done;
}

export async function readyRuntime(id, signal, chat) {
  if (reloading?.id === id) await reloading.done;
  signal.throwIfAborted();
  if (live?.project.id !== id) throw Error('Scene changed');
  const scope = scopes.get(signal);
  if (scope?.live === live && scope.revision === live.revision && scope.backend === live.status().backend) return scope.context;
  chat ??= scope?.chat;
  if (!chat) return live;
  const current = live;
  const context = {
    ...current,
    ...current.beginAgentTask?.(signal, chat, current),
    requestPanel: (title, done) => current.requestPanel(title, done, chat),
  };
  if (chat.binding) {
    context.sleep = () => session.sleep(chat, signal);
    context.ruaSession = session.ruaSession;
  }
  scopes.set(signal, { live, context, chat, revision: live.revision, backend: live.status().backend });
  return context;
}

export function mountAgent(context, editor, showChat, createChat, setColumn, picked) {
  const instance = (live = { ...context, editor, showChat, setColumn, picked });
  if (context.permissionFor)
    Object.defineProperty(instance, 'permission', { get: () => context.permissionFor(turns()) });
  const id = context.project.id;
  if (!session) {
    chooseChat(activeId, id);
    session = createChat();
  } else if (previousScene !== id) {
    session.newChat();
  }
  const preview = () => session.preview(instance.cameraPreviews.selected());
  if (instance.cameraPreviews) {
    instance.cameraNodes.events.addEventListener('preview', preview);
    preview();
  }
  instance.objectLink = (object, attach) => {
    instance.selectedObject = object;
    session.objectLink(object, attach);
    if (attach && !turns().binding) showChat();
  };
  instance.showLocalChat = (call) => {
    session.local(call);
    showChat();
  };
  instance.requestPanel = (title, done, chat = turns()) => {
    if (live !== instance) throw Error('Scene changed');
    if (turns() === chat) showChat();
    return session.requestPanel(title, done, chat);
  };
  previousScene = id;
  session.node.id = 'create-chat';
  context.detail.before(session.node);
  session.refresh();
  return {
    node: session.node,
    stop(options) {
      if (!options?.except || options.except !== instance.localSignal) instance.releaseLocal?.();
      session.stop(options);
    },
    renew(sceneCommand) {
      instance.sceneCommand = sceneCommand;
      instance.revision = (instance.revision ?? 0) + 1;
      if (instance.selectedObject) instance.objectLink(null);
      delete instance.linkedObject;
    },
    restoreChat: reloading?.id === id && reloading.chat,
    show: session.show,
    suggest: session.suggest,
    newChat: session.newChat,
    backend() {
      delete instance.linkedObject;
      if (live === instance) session.backend();
    },
    reset() {
      instance.releaseLocal?.();
      session.stop();
      session.refresh();
    },
    detach() {
      if (instance.cameraPreviews) instance.cameraNodes.events.removeEventListener('preview', preview);
      if (live !== instance) return;
      if (instance.cameraPreviews) session.preview(null);
      instance.releaseLocal?.();
      if (instance.selectedObject) session.objectLink(null);
      if (reloading?.id !== id) session.stop();
      context.permission?.revoke();
      session.node.remove();
      live = null;
    },
  };
}

export async function openScene(id, signal) {
  const [{ sceneEntry }, { canOpenOnDevice }] = await Promise.all([
    import('../scenes/index.js'),
    import('../ui/mobile-layout.js'),
  ]);
  const entry = sceneEntry(id);
  if (!(entry?.workspace || entry?.studio) || !canOpenOnDevice(id)) throw Error('Select a workspace');
  if (live?.project.id === id) return id;
  if (live?.status().backend === 'real') throw Error('Switch to SIM before changing scenes');
  const { app } = await import('../main.js');
  signal.throwIfAborted();
  await app.select(id);
  return id;
}
