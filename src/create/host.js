import { directory, chooseChat, activeId, turns } from './storage.js';
import { sceneEntry } from '../scenes/index.js';
import { canOpenOnDevice } from '../ui/mobile-layout.js';

let live, session;
export const activeProject = () => live?.project;
export const runtime = () => live;

export function mountAgent(context, editor, showChat, createChat, setColumn, picked) {
  const instance = live = { ...context, editor, showChat, setColumn, picked };
  if (!directory() || (!turns().length && directory() !== context.project.id)) chooseChat(activeId, context.project.id);
  session ??= createChat();
  session.node.id = 'create-chat';
  context.detail.before(session.node);
  session.refresh();
  return {
    node: session.node, show: session.show, newChat: session.newChat,
    backend(value) { if (live === instance) session.backend(value); },
    reset() { session.stop(); session.refresh(); },
    detach() {
      if (live !== instance) return;
      session.stop();
      context.permission.revoke();
      session.node.remove();
      live = null;
    },
  };
}

export async function openScene(id, signal) {
  if (!(sceneEntry(id)?.notebook || sceneEntry(id)?.studio) || !canOpenOnDevice(id)) throw Error('Select a Create scene');
  if (live?.project.id === id) return id;
  if (live?.status().backend === 'real') throw Error('Switch to SIM before changing scenes');
  const { app } = await import('../main.js');
  signal.throwIfAborted();
  await app.select(id);
  return id;
}
