import { msg } from '../../locales/index.js';

export default [{ label: () => msg.demo.engraving, value: ({ engraving, progress }) => `${engraving || msg.demo.preparingEngraving} · ${Math.round((progress || 0) * 100)}%` }];
