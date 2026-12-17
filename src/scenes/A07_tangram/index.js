import { msg } from '../../locales/index.js';
import { bindStatusPanel, setStatusText } from '../shared/status-panel.js';
export { default as intro, demoIntro } from './intro.js';

const puzzleShapes = [[0, msg.puzzle.circle, '●'], [4, msg.puzzle.oval, '⬭'], [2, msg.puzzle.square, '■'], [3, msg.puzzle.rectangle, '▬'], [1, msg.puzzle.triangle, '▲']];

export const panel = ({ button, icon }) => `<div class="button-row puzzle-actions">${button('objects', msg.puzzle.shuffle)}${button('reset-motion', msg.popcorn.resetMotion)}</div><div class="observation shape-status"><div id="pieces" class="pieces" aria-label="${msg.puzzle.status}" aria-live="polite">${puzzleShapes.map(([id, name, symbol]) => `<span data-piece="${id}"><span class="piece-label"><span class="piece-symbol" aria-hidden="true">${symbol}</span>${name}</span><small><span class="piece-state">${msg.puzzle.outside}</span><span class="piece-check" hidden>${icon('check', 16)}</span></small></span>`).join('')}</div></div>`;

export const observe = bindStatusPanel('#pieces', 'piece', [], (card) => {
  const rows = [...card.querySelectorAll('[data-piece]')].map((row) => ({
    id: Number(row.dataset.piece), state: row.querySelector('.piece-state'), badge: row.querySelector('small'), check: row.querySelector('.piece-check'),
  }));
  return ({ pieces }) => {
    if (!pieces) return;
    for (const { id, state, badge, check } of rows) {
      const value = pieces[id], done = value === 'placed';
      setStatusText(state, done ? msg.common.done : msg.puzzle[value]);
      badge.classList.toggle('complete', done);
      check.toggleAttribute('hidden', !done);
    }
  };
});
