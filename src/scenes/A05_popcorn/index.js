import { msg } from '../../language.js';
export { default as intro, demoIntro } from './intro.js';

export const panel = ({ button, icon }) => `<div class="button-row">${button('grains', msg.popcorn.reset)}${button('reset-motion', msg.popcorn.resetMotion)}</div><div class="observation fill-counter"><div><strong>${msg.popcorn.collected}</strong><span id="fill-message">${msg.popcorn.goal}</span></div><div><b id="filled">0</b><span>/10</span></div></div>`;

export function observe(status, { root, detail, state }) {
    const filled = root.querySelector('#filled');
    if (filled) { filled.textContent = status.filled; const done = status.filled >= 10; const message = root.querySelector('#fill-message'); message.textContent = done ? msg.popcorn.done : msg.popcorn.goal; message.classList.toggle('complete', done); }
}
