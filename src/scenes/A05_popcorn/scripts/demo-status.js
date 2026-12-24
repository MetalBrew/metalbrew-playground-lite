import { msg } from './messages.js';

export default [
  {
    label: () => msg.popcorn.status,
    value: ({ filled }) => `${filled ?? 0} / 10`,
    complete: ({ filled }) => filled >= 10,
  },
];
