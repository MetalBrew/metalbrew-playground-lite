// Public, read-only files shared by the dev server, production build and access middleware.
export const bridgeFiles = new Map([
  ['/bridge.md', 'INSTALL.md'],
  ['/bridge/bridge.mjs', 'bridge.mjs'],
  ['/bridge/SKILL.md', 'SKILL.md'],
]);

export const bridgeType = (path) =>
  path.endsWith('.md') ? 'text/markdown; charset=utf-8' : 'text/plain; charset=utf-8';
