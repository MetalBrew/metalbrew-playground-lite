import { msg } from './messages.js';
import { bindStatusPanel, setStatusText } from '@lite/shared/status-panel.js';
export const demoIntro = msg.puzzle.demo;

export const observe = bindStatusPanel('#pieces', 'piece', [], (card) => {
  const rows = [...card.querySelectorAll('[data-piece]')].map((row) => ({
    id: Number(row.dataset.piece),
    state: row.querySelector('.piece-state'),
    badge: row.querySelector('small'),
    check: row.querySelector('.piece-check'),
  }));
  return ({ pieces }) => {
    if (!pieces) return;
    for (const { id, state, badge, check } of rows) {
      const value = pieces[id],
        done = value === 'placed';
      setStatusText(state, done ? msg.common.done : msg.puzzle[value]);
      badge.classList.toggle('complete', done);
      check.toggleAttribute('hidden', !done);
    }
  };
});
