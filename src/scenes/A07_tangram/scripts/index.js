import { msg } from './messages.js';
import { panelCommands } from '@lite/shared/scene-command.js';
import { bindStatusPanel, setStatusText } from '@lite/shared/status-panel.js';
export const demoIntro = msg.puzzle.demo;

export const sceneCommand = panelCommands({
  objects: 'Shuffle pieces (随机摆放拼板). Returns pieces',
  'reset-motion': 'Reset robot motion only (重置动作)',
});

export const observe = bindStatusPanel('#pieces', 'piece', [], (card) => {
  const rows = [...card.querySelectorAll('[data-piece]')].map((row) => ({
    id: Number(row.dataset.piece),
    state: row.querySelector('.piece-state'),
    badge: row.querySelector('small'),
  }));
  return ({ pieces }) => {
    if (!pieces) return;
    for (const { id, state, badge } of rows) {
      const value = pieces[id],
        done = value === 'placed';
      setStatusText(state, done ? msg.common.done : msg.puzzle[value]);
      badge.classList.toggle('complete', done);
    }
  };
});
