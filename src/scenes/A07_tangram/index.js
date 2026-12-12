import { msg } from '../../language.js';
export { default as intro, demoIntro } from './intro.js';

const puzzleShapes = [[0, msg.puzzle.circle, '●'], [4, msg.puzzle.oval, '⬭'], [2, msg.puzzle.square, '■'], [3, msg.puzzle.rectangle, '▬'], [1, msg.puzzle.triangle, '▲']];

export const panel = ({ button, icon }) => `<div class="button-row puzzle-actions">${button('objects', msg.puzzle.shuffle)}${button('reset-motion', msg.popcorn.resetMotion)}</div><div class="observation shape-status"><div id="pieces" class="pieces" aria-label="${msg.puzzle.status}" aria-live="polite">${puzzleShapes.map(([id, name, symbol]) => `<span data-piece="${id}"><span class="piece-label"><span class="piece-symbol" aria-hidden="true">${symbol}</span>${name}</span><small><span class="piece-state">${msg.puzzle.outside}</span><span class="piece-check" hidden>${icon('check', 16)}</span></small></span>`).join('')}</div></div>`;

export function observe(status, { root }) {
  if (!status.pieces) return;
  root.querySelectorAll('#pieces [data-piece]').forEach((row) => {
    const value = status.pieces[Number(row.dataset.piece)], done = value === 'placed';
    row.querySelector('.piece-state').textContent = done ? msg.common.done : msg.puzzle[value];
    row.querySelector('small').classList.toggle('complete', done);
    row.querySelector('.piece-check').hidden = !done;
  });
}
