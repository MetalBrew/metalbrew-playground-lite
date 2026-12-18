// Files and conversations live only for the lifetime of this page.
export const conversations = new Map([['default', []]]);
export let activeId = 'default';
export const turns = () => conversations.get(activeId);
export const projects = new Map();
export const directories = new Map();
export const directory = () => directories.get(activeId);
export function chooseChat(id, scene) {
  if (!conversations.has(id)) conversations.set(id, []);
  // A draft follows the open example. The first submitted turn pins its directory.
  const first = conversations.get(id)[0];
  const folder = first ? first.directory ?? directories.get(id) ?? scene : scene;
  if (folder) directories.set(id, folder);
  activeId = id;
}
