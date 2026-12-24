import { msg } from './messages.js';
import { bindStatusPanel, setStatusText } from '@lite/shared/status-panel.js';
export const demoIntro = msg.popcorn.demo;

export const observe = bindStatusPanel(
  '.fill-counter',
  'fill',
  ['count', 'message'],
  (_, { count, message }) =>
    ({ filled }) => {
      if (filled === undefined) return;
      const done = filled >= 10;
      setStatusText(count, String(filled));
      setStatusText(message, done ? msg.popcorn.done : msg.popcorn.goal);
      message.classList.toggle('complete', done);
    },
);
