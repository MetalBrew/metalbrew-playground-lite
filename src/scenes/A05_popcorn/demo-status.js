import { msg } from '../../locales/index.js';

export default [{ label: () => msg.demo.popcorn, value: ({ filled }) => `${filled ?? 0} / 10`, complete: ({ filled }) => filled >= 10 }];
