import { createTeam } from './rua/team.js';

export const conversations = new Map([['default', []]]);
export let activeId = 'default';
export const turns = () => conversations.get(activeId);
export const directories = new Map();
export const directory = () => directories.get(activeId);
export function chooseChat(id, scene) {
  if (!conversations.has(id)) conversations.set(id, []);
  const first = conversations.get(id)[0];
  const folder = first ? first.directory ?? directories.get(id) ?? scene : scene;
  if (folder) directories.set(id, folder);
  activeId = id;
}

export function resetChat(id) {
  const chat = conversations.get(id);
  chat.task?.stop();
  if (chat.binding) {
    conversations.set(id, Object.assign([], { binding: { ...chat.binding } }));
    syncTeam();
    return;
  }
  conversations.delete(id);
  directories.delete(id);
}

export const ruaId = (name, backend = 'sim') => 'rua:' + backend + ':' + name;

const makeTeam = backend => createTeam(id => !!conversations.get(ruaId(id, backend))?.task);
export const teams = { sim: makeTeam('sim'), real: makeTeam('real') };
function syncTeam() {
  const members = { sim: [], real: [] };
  for (const [id, { binding }] of conversations) {
    if (binding && id === ruaId(binding.id, binding.backend)) members[binding.backend].push(binding);
  }
  for (const backend in teams) teams[backend].sync(members[backend]);
}

export function syncRua(project, roster) {
  const targets = new Map();
  for (const backend in roster) {
    for (const robot of roster[backend]) targets.set(ruaId(robot.id, backend), { ...robot, backend });
  }
  for (const [id, chat] of conversations) {
    const target = chat.binding;
    if (!target) continue;
    const robot = targets.get(id);
    if (!robot || target.project !== project || target.identity !== robot.identity) {
      chat.task?.stop();
      conversations.delete(id);
      directories.delete(id);
    }
  }
  for (const [id, { id: name, identity, color, backend }] of targets) {
    if (!conversations.has(id)) {
      const binding = { project, backend, id: name, identity, color };
      conversations.set(id, Object.assign([], { binding }));
      directories.set(id, project);
    } else conversations.get(id).binding.color = color;
  }
  syncTeam();
}
