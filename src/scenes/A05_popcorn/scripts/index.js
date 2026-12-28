import { msg } from './messages.js';
import { panelCommands } from '@lite/shared/scene-command.js';
import { bindStatusPanel, setStatusText } from '@lite/shared/status-panel.js';
export const demoIntro = msg.popcorn.demo;

export const sceneCommand = panelCommands({
  grains: 'Reset popcorn (重置爆米花). Returns filled and recycled',
  'reset-motion': 'Reset robot motion only (重置动作)',
});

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
