import { ruaCapabilities } from '../workspace/rua-capabilities.js';
import { createTeam } from './rua/team.js';

export const conversations = new Map([['default', []]]);
export let activeId = 'default';
export const turns = () => conversations.get(activeId);
export const directories = new Map();
export const directory = () => directories.get(activeId);
export function chooseChat(id, scene) {
  if (!conversations.has(id)) conversations.set(id, []);
  const chat = conversations.get(id);
  const folder =
    chat.binding?.project ?? chat[0]?.directory ?? (chat.length ? directories.get(id) : null) ?? scene;
  if (folder) directories.set(id, folder);
  activeId = id;
}

export function conversationModel(chat, defaults, catalog) {
  const choice = chat.modelChoice;
  const config = { ...defaults };
  if (choice && choice.baseUrl === defaults.baseUrl && choice.model !== defaults.model) {
    config.model = choice.model;
    delete config.context;
    delete config.threshold;
  }
  config.metadata = catalog?.get(config.model);
  config.endpoints = config.metadata?.supported_endpoint_types;
  return config;
}

export function resetChat(id) {
  const chat = conversations.get(id);
  chat.task?.stop();
  if (chat.binding) {
    conversations.set(id, Object.assign([], { binding: { ...chat.binding } }));
    syncTeam(chat.binding.project);
    return;
  }
  conversations.delete(id);
  directories.delete(id);
}

export const ruaId = (name, backend = 'sim') => 'rua:' + backend + ':' + name;

const makeTeam = (backend) => createTeam((id) => !!conversations.get(ruaId(id, backend))?.task);
export const teams = { sim: makeTeam('sim'), real: makeTeam('real') };
export function syncTeam(project, config) {
  const members = { sim: [], real: [] };
  for (const [id, { binding, task }] of conversations) {
    if (!binding || id !== ruaId(binding.id, binding.backend)) continue;
    if (config) binding.team = task?.item.capabilities.team ?? ruaCapabilities(config, binding.id).team;
    if (binding.team) members[binding.backend].push(binding);
  }
  for (const backend in teams) teams[backend].sync(project, members[backend]);
}

const realChats = new WeakMap();

export function syncRua(project, roster, config) {
  const targets = new Map();
  for (const backend in roster) {
    for (const robot of roster[backend]) targets.set(ruaId(robot.id, backend), { ...robot, backend });
  }
  for (const [id, chat] of conversations) {
    const target = chat.binding;
    if (!target) continue;
    const robot = targets.get(id);
    const same = robot && target.identity === robot.identity && target.connection === robot.connection;
    if (!same || target.project !== project) {
      chat.task?.stop();
      if (target.backend === 'real' && same) {
        target.project = project;
        directories.set(id, project);
        continue;
      }
      if (target.connection) realChats.set(target.connection, chat);
      conversations.delete(id);
      directories.delete(id);
    }
  }
  for (const [id, { id: name, identity, color, backend, connection }] of targets) {
    if (!conversations.has(id)) {
      const chat = realChats.get(connection) ?? [];
      chat.binding ??= { backend, id: name, identity, connection, group: connection ?? {} };
      Object.assign(chat.binding, { project, color });
      conversations.set(id, chat);
      directories.set(id, project);
      realChats.delete(connection);
    } else conversations.get(id).binding.color = color;
  }
  syncTeam(project, config ?? {});
}
